import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";

process.env.DATABASE_URL ??= "postgresql://clinic:***@localhost:5432/soap_ehr";
process.env.API_DRY_RUN = "true";
process.env.PLUGIN_SECRET_ENCRYPTION_KEY = randomBytes(32).toString("base64"); // throwaway: the env schema demands one with a plugin URL
process.env.MEUEXAME_API_BASE_URL = "http://meuexame.test/";

const { env } = await import("~/lib/env.server");
const { meuExameRequest } = await import("./client.server");

/**
 * Contract of the MeuExame client: what the app sends to the exam service and how it reads the
 * answer. `fetch` is stubbed, so no socket is opened and nothing is stored anywhere.
 */
type Call = { init?: RequestInit; url: string };

async function withService(answer: Response | Error, run: (calls: Call[]) => Promise<void>) {
  const original = globalThis.fetch;
  const calls: Call[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ init, url });
    if (answer instanceof Error) throw answer;
    return answer;
  }) as typeof fetch;
  try {
    await run(calls);
  } finally {
    globalThis.fetch = original;
  }
}

test("the request goes to the configured base URL with the user's token, a timeout and the caller's headers", async () => {
  await withService(Response.json({ job_id: "j1", status: "queued" }, { status: 202 }), async (calls) => {
    const { payload, response } = await meuExameRequest("/api/v1/exam-jobs", "user-token", {
      headers: { "Idempotency-Key": "7:abc" },
      method: "POST",
    });

    assert.equal(calls[0].url, "http://meuexame.test/api/v1/exam-jobs"); // no double slash from the trailing one
    const headers = calls[0].init?.headers as Record<string, string>;
    assert.equal(headers.Authorization, "Bearer user-token");
    assert.equal(headers["Idempotency-Key"], "7:abc");
    assert.ok(calls[0].init?.signal instanceof AbortSignal); // a stuck service cannot hold the clinical route
    assert.equal(response.status, 202);
    assert.deepEqual(payload, { job_id: "j1", status: "queued" });
  });
});

test("a reply that is not JSON reads as an empty payload, so the caller shows its own message", async () => {
  await withService(new Response("<html>bad gateway</html>", { headers: { "content-type": "text/html" }, status: 502 }), async () => {
    const { payload, response } = await meuExameRequest("/api/v1/exam-jobs/j1", "t");

    assert.equal(response.status, 502);
    assert.deepEqual(payload, {});
  });
});

test("a stopped service rejects the call, and without a base URL the plugin says it is unavailable", async () => {
  await withService(new TypeError("fetch failed"), async () => {
    await assert.rejects(meuExameRequest("/api/v1/exam-jobs/j1", "t"), /fetch failed/);
  });

  const configured = env.MEUEXAME_API_BASE_URL;
  env.MEUEXAME_API_BASE_URL = undefined;
  try {
    await withService(Response.json({}), async (calls) => {
      await assert.rejects(meuExameRequest("/api/v1/exam-jobs", "t"), /Plugin MeuExame não está disponível/);
      assert.equal(calls.length, 0);
    });
  } finally {
    env.MEUEXAME_API_BASE_URL = configured;
  }
});
