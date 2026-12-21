import assert from "node:assert/strict";
import test from "node:test";

import { PrivacyFailure } from "../../app/lib/privacy/failure";
import { parseArgs } from "./args";
import { EtlFailure, failureLabel } from "./failure";

function usageError(argv: string[]) {
  try {
    parseArgs(argv);
  } catch (error) {
    assert.ok(error instanceof EtlFailure);
    return error;
  }
  assert.fail(`expected a usage error for ${JSON.stringify(argv)}`);
}

test("accepts the three commands, and --dry-run only for plan", () => {
  assert.deepEqual(parseArgs(["plan"]), { command: "plan", dryRun: false });
  assert.deepEqual(parseArgs(["plan", "--dry-run"]), { command: "plan", dryRun: true });
  assert.deepEqual(parseArgs(["run"]), { command: "run", dryRun: false });
  assert.deepEqual(parseArgs(["verify"]), { command: "verify", dryRun: false });
});

test("rejects a missing or unknown command, unknown flags and extra arguments", () => {
  for (const argv of [
    [],
    ["publish"],
    ["plan", "--dryrun"],
    ["plan", "--dry-run", "--dry-run"],
    ["plan", "extra"],
    ["run", "--dry-run"],
    ["verify", "--dry-run"],
    ["run", "--force"],
    ["--dry-run", "plan"],
  ]) {
    assert.equal(usageError(argv).code, "usage", JSON.stringify(argv));
  }
});

test("a failure label is a fixed code, never the message of whatever was thrown", () => {
  const leaky = new Error('insert into omop.note (note_text) values ($1) -- "Filha Zoelma Idenor" with parameters');
  assert.equal(failureLabel(leaky), "unexpected");
  assert.equal(failureLabel("a string with Zoelma"), "unexpected");
  assert.equal(failureLabel(new EtlFailure("verification_failed")), "verification_failed");
  assert.equal(failureLabel(new PrivacyFailure("ner_busy")), "privacy_incomplete:ner_busy");
  assert.equal(failureLabel(Object.assign(new Error("duplicate key value violates unique constraint"), { code: "23505" })), "database_error");
});

test("a failure carries only its code as the message", () => {
  const error = new EtlFailure("source_read");
  assert.equal(error.message, "source_read");
});
