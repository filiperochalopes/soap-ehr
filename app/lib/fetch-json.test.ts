import assert from "node:assert/strict";
import test from "node:test";

import { fetchJson } from "./fetch-json";

function reply(body: BodyInit | null, init?: ResponseInit) {
  return (async () => new Response(body, init)) as unknown as typeof fetch;
}

test("a successful JSON reply gives its data", async () => {
  const result = await fetchJson<{ total: number }>("/x", undefined, reply(JSON.stringify({ total: 3 })));

  assert.deepEqual(result, { data: { total: 3 }, ok: true });
});

test("the request is passed through unchanged", async () => {
  let seen: { init?: RequestInit; url: unknown } | null = null;
  const spy = (async (url: unknown, init?: RequestInit) => {
    seen = { init, url };
    return new Response("{}");
  }) as unknown as typeof fetch;

  await fetchJson("/patients/1/details", { method: "POST" }, spy);

  assert.deepEqual(seen, { init: { method: "POST" }, url: "/patients/1/details" });
});

test("a failed request (no network) is a result, never an exception", async () => {
  const offline = (async () => {
    throw new TypeError("Failed to fetch");
  }) as unknown as typeof fetch;

  assert.deepEqual(await fetchJson("/x", undefined, offline), { ok: false, status: null });
});

test("an error status is a result that carries the status", async () => {
  assert.deepEqual(await fetchJson("/x", undefined, reply("nope", { status: 500 })), { ok: false, status: 500 });
  assert.deepEqual(await fetchJson("/x", undefined, reply("nope", { status: 404 })), { ok: false, status: 404 });
  assert.deepEqual(await fetchJson("/x", undefined, reply("nope", { status: 401 })), { ok: false, status: 401 });
});

test("an error status that still carries a JSON body keeps the data, so a message can be shown", async () => {
  const result = await fetchJson<{ error: string }>("/x", undefined, reply(JSON.stringify({ error: "Name is required" }), { status: 400 }));

  assert.deepEqual(result, { data: { error: "Name is required" }, ok: false, status: 400 });
});

test("a success that is not JSON is a failure, not a crash", async () => {
  assert.deepEqual(await fetchJson("/x", undefined, reply("<html>login</html>", { status: 200 })), { ok: false, status: 200 });
  assert.deepEqual(await fetchJson("/x", undefined, reply("", { status: 200 })), { ok: false, status: 200 });
});
