import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

/**
 * Runs the real scripts/omop-nightly.sh against a fake `docker` on PATH. The fake records each call, keeps "is the
 * NER container up" as a file and fails or stalls on request, so every branch of the orchestrator is exercised without
 * models, a database or Docker. The real stack is exercised separately (docs/omop.md, "Nightly job").
 */
const script = new URL("./omop-nightly.sh", import.meta.url).pathname;
const roots: string[] = [];

const FAKE_DOCKER = [
  "#!/bin/sh",
  'echo "$*" >> "$FAKE_DIR/calls.log"',
  'case "$*" in',
  '  *" ps "*) [ -e "$FAKE_DIR/ner.up" ] && echo fakecontainer; exit 0 ;;',
  '  *" up "*) touch "$FAKE_DIR/ner.up"; echo up-called >> "$FAKE_DIR/events.log"; exit "${FAKE_UP_EXIT:-0}" ;;',
  '  *" stop "*) [ -z "$FAKE_STOP_FAILS" ] && rm -f "$FAKE_DIR/ner.up"; echo ner-stopped >> "$FAKE_DIR/events.log"; exit 0 ;;',
  '  *" run "*)',
  '    rm -f "$FAKE_DIR/killed"',
  '    case "$*" in',
  '      *" plan") [ -n "$FAKE_PLAN_EMPTY" ] && { echo "{}"; exit 0; }; printf \'{\\n  "work": {\\n    "notesToProtect": %s\\n  }\\n}\\n\' "${FAKE_TO_PROTECT:-0}"; exit "${FAKE_PLAN_EXIT:-0}" ;;',
  '      *" verify") echo verify-called >> "$FAKE_DIR/events.log"; echo \'{"result":"verified"}\'; exit "${FAKE_VERIFY_EXIT:-0}" ;;',
  "      *)",
  '        echo run-start >> "$FAKE_DIR/events.log"',
  "        waited=0",
  '        while [ "$waited" -lt "${FAKE_RUN_TICKS:-0}" ]; do',
  '          [ -e "$FAKE_DIR/killed" ] && { echo run-killed >> "$FAKE_DIR/events.log"; exit 137; }',
  "          sleep 0.2; waited=$((waited + 1))",
  "        done",
  '        echo run-end >> "$FAKE_DIR/events.log"; echo \'{"runId":"x"}\'; exit "${FAKE_RUN_EXIT:-0}" ;;',
  "    esac ;;",
  '  *"rm -f soap-ehr-etl-job"*) touch "$FAKE_DIR/killed"; echo job-removed >> "$FAKE_DIR/events.log"; exit 0 ;;',
  '  *"stats "*) echo "120MiB / 1GiB"; exit 0 ;;',
  "esac",
  "exit 0",
].join("\n");

function harness() {
  const root = mkdtempSync(join(tmpdir(), "omop-nightly-"));
  roots.push(root);
  const bin = join(root, "bin");
  const fake = join(root, "fake");
  const state = join(root, "state");
  mkdirSync(bin);
  mkdirSync(fake);
  writeFileSync(join(bin, "docker"), FAKE_DOCKER);
  chmodSync(join(bin, "docker"), 0o755);
  const env = (extra: Record<string, string> = {}) => ({
    ...process.env,
    FAKE_DIR: fake,
    OMOP_NIGHTLY_STATE_DIR: state,
    PATH: `${bin}:${process.env.PATH}`,
    ...extra,
  });
  const start = (args: string[], extra: Record<string, string> = {}) => {
    const child = spawn("sh", [script, ...args], { env: env(extra), stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    const done = new Promise<{ code: number | null; out: string }>((resolve) =>
      child.on("exit", (code, signal) => resolve({ code: code ?? (signal ? 128 : null), out })),
    );
    return { child, done };
  };
  const events = () => (existsSync(join(fake, "events.log")) ? readFileSync(join(fake, "events.log"), "utf8").trim().split("\n") : []);
  // the script also removes a leftover job container before every step, so ordering assertions ignore those removes
  const steps = () => events().filter((event) => event !== "job-removed");
  const status = (key: string) =>
    readFileSync(join(state, "status"), "utf8")
      .split("\n")
      .find((line) => line.startsWith(`${key}=`))
      ?.slice(key.length + 1);
  const logLines = () =>
    readFileSync(join(state, "log.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  return { events, fake, logLines, start, state, status, steps };
}

after(() => {
  for (const root of roots) {
    rmSync(root, { force: true, recursive: true });
  }
});

async function waitFor(predicate: () => boolean, label: string) {
  for (let i = 0; i < 100; i += 1) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail(`timed out waiting for ${label}`);
}

test("no text to protect: the NER never starts, but the run and the verification still happen", async () => {
  const h = harness();
  const { code } = await h.start(["run"], { FAKE_TO_PROTECT: "0" }).done;
  assert.equal(code, 0);
  assert.deepEqual(h.steps(), ["run-start", "run-end", "verify-called"]);
  assert.equal(h.status("last_attempt_result"), "ok");
  assert.ok(h.status("last_success_epoch"));
  assert.equal(h.logLines().at(-1)?.ner, "not_needed");
});

test("text to protect: starts the NER, waits for health, runs, verifies and stops only its own instance", async () => {
  const h = harness();
  const { code } = await h.start(["run"], { FAKE_RUN_TICKS: "8", FAKE_TO_PROTECT: "3" }).done;
  assert.equal(code, 0);
  assert.deepEqual(h.steps(), ["up-called", "run-start", "run-end", "verify-called", "ner-stopped"]);
  assert.equal(existsSync(join(h.fake, "ner.up")), false);
  const calls = readFileSync(join(h.fake, "calls.log"), "utf8");
  assert.match(calls, /up -d --wait --wait-timeout 180 soap-ehr-ner/);
  assert.match(calls, /run --rm -T --name soap-ehr-etl-job soap-ehr-etl run/);
  const last = h.logLines().at(-1)!;
  assert.equal(last.ner, "started");
  assert.equal(last.notes_to_protect, 3);
  assert.equal(last.ner_peak_mib, 120);
  assert.equal(h.status("ner_started_by_job"), "0");
});

test("a NER someone else already runs is used and never stopped", async () => {
  const h = harness();
  writeFileSync(join(h.fake, "ner.up"), "");
  const { code } = await h.start(["run"], { FAKE_TO_PROTECT: "2" }).done;
  assert.equal(code, 0);
  assert.deepEqual(h.steps(), ["run-start", "run-end", "verify-called"]);
  assert.equal(existsSync(join(h.fake, "ner.up")), true);
  assert.equal(h.logLines().at(-1)?.ner, "already_running");
});

test("NER not healthy in time: exit 11, no ETL run, and the instance the job started is stopped", async () => {
  const h = harness();
  const { code } = await h.start(["run"], { FAKE_TO_PROTECT: "1", FAKE_UP_EXIT: "1" }).done;
  assert.equal(code, 11);
  assert.deepEqual(h.steps(), ["up-called", "ner-stopped"]);
  assert.equal(h.status("last_attempt_result"), "failed_ner_health");
  assert.equal(h.status("last_success_epoch"), undefined);
});

test("a failed plan stops before anything is started", async () => {
  const h = harness();
  const { code } = await h.start(["run"], { FAKE_PLAN_EXIT: "1", FAKE_TO_PROTECT: "5" }).done;
  assert.equal(code, 10);
  assert.deepEqual(h.steps(), []);
  assert.equal(h.status("last_attempt_result"), "failed_plan");
});

test("a plan report without the work counter is a failed plan, never \"nothing to protect\"", async () => {
  const h = harness();
  const { code } = await h.start(["run"], { FAKE_PLAN_EMPTY: "1" }).done;
  assert.equal(code, 10);
  assert.deepEqual(h.steps(), []);
  assert.equal(h.status("last_attempt_result"), "failed_plan");
});

test("a NER that cannot be stopped is reported, fails the night and is retried by the next run", async () => {
  const h = harness();
  const first = await h.start(["run"], { FAKE_STOP_FAILS: "1", FAKE_TO_PROTECT: "1" }).done;
  assert.equal(first.code, 15);
  assert.equal(h.status("last_attempt_result"), "ok"); // the data was published; only the cleanup failed
  assert.equal(h.status("ner_started_by_job"), "1");
  assert.ok(h.logLines().some((line) => line.event === "ner_stop_failed"));
  const second = await h.start(["run"], { FAKE_TO_PROTECT: "0" }).done;
  assert.equal(second.code, 0);
  assert.equal(existsSync(join(h.fake, "ner.up")), false);
  assert.equal(h.status("ner_started_by_job"), "0");
});

test("a failed ETL run skips the verification, stops the NER and never records a success", async () => {
  const h = harness();
  const { code } = await h.start(["run"], { FAKE_RUN_EXIT: "1", FAKE_TO_PROTECT: "1" }).done;
  assert.equal(code, 12);
  assert.deepEqual(h.steps(), ["up-called", "run-start", "run-end", "ner-stopped"]);
  assert.equal(h.status("last_attempt_result"), "failed_run");
  assert.equal(h.status("last_success_epoch"), undefined);
});

test("a failed verification is a failed night even though the run finished", async () => {
  const h = harness();
  const { code } = await h.start(["run"], { FAKE_TO_PROTECT: "1", FAKE_VERIFY_EXIT: "1" }).done;
  assert.equal(code, 13);
  assert.equal(h.status("last_attempt_result"), "failed_verify");
  assert.equal(h.status("last_success_epoch"), undefined);
  assert.equal(existsSync(join(h.fake, "ner.up")), false);
});

test("a run past its time limit is killed, reported as such and leaves the NER stopped", async () => {
  const h = harness();
  const { code } = await h.start(["run"], { FAKE_RUN_TICKS: "100", FAKE_TO_PROTECT: "1", OMOP_RUN_TIMEOUT: "1" }).done;
  assert.equal(code, 14);
  assert.ok(h.events().includes("run-killed"));
  assert.equal(h.status("last_attempt_result"), "failed_run_timeout");
  assert.equal(existsSync(join(h.fake, "ner.up")), false);
});

test("two simultaneous triggers produce one execution", async () => {
  const h = harness();
  const extra = { FAKE_RUN_TICKS: "10", FAKE_TO_PROTECT: "1" };
  const first = h.start(["run"], extra);
  await waitFor(() => existsSync(join(h.state, "lock", "pid")), "the first run to take the lock");
  const second = h.start(["run"], extra);
  const codes = (await Promise.all([first.done, second.done])).map((result) => result.code).sort();
  assert.deepEqual(codes, [0, 20]);
  assert.equal(h.steps().filter((event) => event === "run-start").length, 1);
  assert.equal(h.events().filter((event) => event === "up-called").length, 1);
});

test("an interrupted run removes the job container, stops its own NER and frees the lock", async () => {
  const h = harness();
  const run = h.start(["run"], { FAKE_RUN_TICKS: "100", FAKE_TO_PROTECT: "1" });
  await waitFor(() => h.events().includes("run-start"), "the ETL run to start");
  run.child.kill("SIGTERM");
  const { code } = await run.done;
  assert.equal(code, 30);
  const afterStart = h.events().slice(h.events().indexOf("run-start"));
  assert.ok(afterStart.includes("job-removed"), "the job container is removed after the interruption, not only before the step");
  assert.ok(h.events().includes("ner-stopped"));
  assert.equal(existsSync(join(h.state, "lock")), false);
  assert.equal(h.status("last_attempt_result"), "interrupted");
});

test("a run killed without cleanup is recovered: stale lock taken over, orphan NER stopped", async () => {
  const h = harness();
  const dead = spawn("true");
  await new Promise((resolve) => dead.on("exit", resolve));
  mkdirSync(join(h.state, "lock"), { recursive: true });
  writeFileSync(join(h.state, "lock", "pid"), String(dead.pid));
  writeFileSync(join(h.state, "status"), "ner_started_by_job=1\n");
  writeFileSync(join(h.fake, "ner.up"), "");
  const { code } = await h.start(["run"], { FAKE_TO_PROTECT: "0" }).done;
  assert.equal(code, 0);
  assert.equal(existsSync(join(h.fake, "ner.up")), false);
  const names = h.logLines().map((line) => line.event);
  assert.ok(names.includes("lock_recovered"));
  assert.ok(names.includes("orphan_ner_stopped"));
});

test("check: ok, late and stale windows, and never-succeeded", async () => {
  const h = harness();
  const hours = (count: number) => Math.floor(Date.now() / 1000) - count * 3600;
  assert.equal((await h.start(["check"]).done).code, 2); // no success yet
  for (const [age, expected, word] of [
    [3, 0, "ok"],
    [25, 0, "ok"],
    [26, 1, "late"],
    [49, 1, "late"],
    [50, 2, "stale"],
    [51, 2, "stale"],
  ] as const) {
    writeFileSync(join(h.state, "status"), `last_success_epoch=${hours(age)}\n`);
    const result = await h.start(["check"]).done;
    assert.equal(result.code, expected);
    assert.match(result.out, new RegExp(`^${word} `));
  }
});

test("unknown commands and extra arguments are refused", async () => {
  const h = harness();
  for (const args of [[], ["bogus"], ["run", "--force"], ["check", "x"]]) {
    assert.equal((await h.start(args).done).code, 1);
  }
  assert.deepEqual(h.steps(), []);
});

test("nothing the job prints or logs carries anything but fixed tokens and numbers", async () => {
  const h = harness();
  const { out } = await h.start(["run"], { FAKE_TO_PROTECT: "2" }).done;
  const allowed = /^[A-Za-z0-9_:.\-"{},]+$/;
  for (const line of out.trim().split("\n")) {
    assert.match(line, allowed);
  }
});
