import assert from "node:assert/strict";
import test from "node:test";

import { PrivacyFailure } from "./failure";
import { createNerClient, nerServiceUrl, type NerOutcome } from "./ner-client.server";

const REVISION = "rev-test-0001";

type Sent = { url: string; init: RequestInit; body: { items: Array<{ id: string; text: string }> } };

/** A fake service: answers every item with the spans `spansFor` returns for its text. */
function fakeService(options: {
  spansFor?: (text: string) => { bertimbau?: unknown; noharm?: unknown };
  reply?: (sent: Sent, call: number) => Response | Promise<Response>;
} = {}) {
  const calls: Sent[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const sent: Sent = { url: String(url), init: init ?? {}, body: JSON.parse(String(init?.body)) };
    calls.push(sent);
    if (options.reply) {
      return options.reply(sent, calls.length);
    }
    const items = sent.body.items.map((item) => ({
      id: item.id,
      models: { bertimbau: [], noharm: [], ...(options.spansFor?.(item.text) ?? {}) },
    }));
    return Response.json({ version: 1, revision: REVISION, items });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

function client(fetchImpl: typeof fetch, extra: Record<string, unknown> = {}) {
  return createNerClient({
    baseUrl: "http://ner.internal:8080",
    authorizedRevisions: [REVISION],
    timeoutMs: 500,
    fetch: fetchImpl,
    ...extra,
  });
}

function codeOf(outcome: NerOutcome | undefined) {
  assert.ok(outcome && !outcome.ok, "expected a failed outcome");
  return outcome.code;
}

test("sends only ephemeral ids and the text, to the fixed detect path", async () => {
  const { calls, fetchImpl } = fakeService();
  await client(fetchImpl).detect([{ key: "CompositionVersion/abc-123", text: "Filha Zoelma veio." }]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "http://ner.internal:8080/v1/detect");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.redirect, "error");
  assert.deepEqual(Object.keys(calls[0].body), ["items"]);
  assert.deepEqual(calls[0].body.items, [{ id: "0", text: "Filha Zoelma veio." }]);
  const headers = new Headers(calls[0].init.headers);
  assert.deepEqual([...headers.keys()], ["content-type"]);
  assert.equal(calls[0].init.credentials, undefined);
});

test("returns each text's spans keyed by the caller's key, whatever order the service answers in", async () => {
  const { fetchImpl } = fakeService({
    reply: (sent) =>
      Response.json({
        version: 1,
        revision: REVISION,
        items: [...sent.body.items].reverse().map((item) => ({
          id: item.id,
          models: {
            bertimbau: item.text.startsWith("A") ? [{ start: 0, end: 1, score: 0.9 }] : [],
            noharm: [],
          },
        })),
      }),
  });
  const { outcomes } = await client(fetchImpl).detect([
    { key: "a", text: "Ana veio." },
    { key: "b", text: "Veio só." },
  ]);
  const a = outcomes.get("a");
  const b = outcomes.get("b");
  assert.ok(a?.ok && b?.ok);
  assert.deepEqual(a.detections.bertimbau, [{ start: 0, end: 1, score: 0.9 }]);
  assert.deepEqual(b.detections.bertimbau, []);
});

test("splits work into batches of at most 32 items, 100k characters and 1 MB", async () => {
  const many = fakeService();
  const items = Array.from({ length: 70 }, (_, index) => ({ key: `k${index}`, text: `texto ${index}` }));
  const { outcomes } = await client(many.fetchImpl).detect(items);
  assert.deepEqual(many.calls.map((call) => call.body.items.length), [32, 32, 6]);
  assert.equal(outcomes.size, 70);

  const long = fakeService();
  const big = Array.from({ length: 7 }, (_, index) => ({ key: `k${index}`, text: "x".repeat(19_000) }));
  await client(long.fetchImpl).detect(big);
  assert.deepEqual(long.calls.map((call) => call.body.items.length), [5, 2]); // 5 x 19k = 95k <= 100k

  const wide = fakeService();
  const emoji = Array.from({ length: 6 }, (_, index) => ({ key: `k${index}`, text: "😀".repeat(9_000) }));
  await client(wide.fetchImpl).detect(emoji); // 18k UTF-16 units each: the 100k total forces a split after 5
  assert.deepEqual(wide.calls.map((call) => call.body.items.length), [5, 1]);
});

test("a body that would pass the byte limit is split even when the character limits allow it", async () => {
  const { calls, fetchImpl } = fakeService();
  const heavy = Array.from({ length: 10 }, (_, index) => ({ key: `k${index}`, text: "\u0000".repeat(100) }));
  await client(fetchImpl, { limits: { maxBodyBytes: 2_000 } }).detect(heavy); // each \u0000 serializes to 6 bytes
  assert.ok(calls.length > 1);
  for (const call of calls) {
    assert.ok(new TextEncoder().encode(JSON.stringify(call.body)).length <= 2_000);
  }
});

test("a text of exactly the limit is sent and a batch of exactly the total limit stays whole", async () => {
  const { calls, fetchImpl } = fakeService();
  const { outcomes } = await client(fetchImpl).detect(
    Array.from({ length: 5 }, (_, index) => ({ key: `k${index}`, text: "x".repeat(20_000) })),
  );
  assert.deepEqual(calls.map((call) => call.body.items.length), [5]);
  assert.ok([...outcomes.values()].every((outcome) => outcome.ok));
});

test("a run that sees two different service builds fails the later batch", async () => {
  const { fetchImpl } = fakeService({
    reply: (sent, call) =>
      Response.json({
        version: 1,
        revision: call === 1 ? REVISION : "rev-test-0002",
        items: sent.body.items.map((item) => ({ id: item.id, models: { bertimbau: [], noharm: [] } })),
      }),
  });
  const items = Array.from({ length: 40 }, (_, index) => ({ key: `k${index}`, text: `texto ${index}` }));
  const { outcomes } = await createNerClient({
    baseUrl: "http://ner.internal:8080",
    authorizedRevisions: [REVISION, "rev-test-0002"],
    fetch: fetchImpl,
  }).detect(items);
  assert.ok(outcomes.get("k0")?.ok);
  assert.equal(codeOf(outcomes.get("k39")), "ner_contract");
});

test("a text longer than the limit is blocked whole and never sent", async () => {
  const { calls, fetchImpl } = fakeService();
  const { outcomes } = await client(fetchImpl).detect([
    { key: "long", text: "x".repeat(20_001) },
    { key: "ok", text: "curto" },
  ]);
  assert.equal(codeOf(outcomes.get("long")), "text_too_long");
  assert.ok(outcomes.get("ok")?.ok);
  assert.equal(calls[0].body.items.length, 1);
});

test("a text with a lone surrogate is blocked and never sent", async () => {
  const { calls, fetchImpl } = fakeService();
  const { outcomes } = await client(fetchImpl).detect([{ key: "bad", text: "nome \uD83D quebrado" }]);
  assert.equal(codeOf(outcomes.get("bad")), "invalid_text");
  assert.equal(calls.length, 0);
});

test("blank text needs no inference and yields empty detections for both models", async () => {
  const { calls, fetchImpl } = fakeService();
  const { outcomes } = await client(fetchImpl).detect([{ key: "blank", text: " \n\t " }]);
  const blank = outcomes.get("blank");
  assert.ok(blank?.ok);
  assert.deepEqual(blank.detections, { bertimbau: [], noharm: [] });
  assert.equal(calls.length, 0);
});

test("a response that does not match the request fails every item of that batch", async () => {
  const cases: Array<[string, (sent: Sent) => unknown]> = [
    ["missing item", (sent) => ({ version: 1, revision: REVISION, items: sent.body.items.slice(1).map((i) => ({ id: i.id, models: { bertimbau: [], noharm: [] } })) })],
    ["extra item", (sent) => ({ version: 1, revision: REVISION, items: [...sent.body.items, { id: "zz" }].map((i) => ({ id: i.id, models: { bertimbau: [], noharm: [] } })) })],
    ["duplicate id", (sent) => ({ version: 1, revision: REVISION, items: [sent.body.items[0], sent.body.items[0]].map((i) => ({ id: i.id, models: { bertimbau: [], noharm: [] } })) })],
    ["missing model key", (sent) => ({ version: 1, revision: REVISION, items: sent.body.items.map((i) => ({ id: i.id, models: { bertimbau: [] } })) })],
    ["model list not an array", (sent) => ({ version: 1, revision: REVISION, items: sent.body.items.map((i) => ({ id: i.id, models: { bertimbau: [], noharm: null } })) })],
    ["wrong version", (sent) => ({ version: 2, revision: REVISION, items: sent.body.items.map((i) => ({ id: i.id, models: { bertimbau: [], noharm: [] } })) })],
    ["unauthorized revision", (sent) => ({ version: 1, revision: "rev-unknown", items: sent.body.items.map((i) => ({ id: i.id, models: { bertimbau: [], noharm: [] } })) })],
    ["id inside the pattern but outside the batch", (sent) => ({ version: 1, revision: REVISION, items: sent.body.items.map((i, index) => ({ id: String(index === 1 ? 7 : index), models: { bertimbau: [], noharm: [] } })) })],
    ["not an object", () => "ok"],
  ];
  for (const [label, build] of cases) {
    const { fetchImpl } = fakeService({ reply: (sent) => Response.json(build(sent)) });
    const { outcomes } = await client(fetchImpl).detect([
      { key: "a", text: "Ana veio." },
      { key: "b", text: "Bia veio." },
    ]);
    assert.equal(codeOf(outcomes.get("a")), "ner_contract", label);
    assert.equal(codeOf(outcomes.get("b")), "ner_contract", label);
  }
});

test("a span outside the text, empty, fractional or splitting a surrogate pair fails the batch", async () => {
  const bad = [
    { start: 0, end: 99, score: 0.9 },
    { start: 3, end: 3, score: 0.9 },
    { start: 4, end: 2, score: 0.9 },
    { start: 0.5, end: 3, score: 0.9 },
    { start: -1, end: 3, score: 0.9 },
    { start: 0, end: 3, score: 7 },
    { start: 0, end: 3, score: -0.1 },
    { start: 0, end: 3, score: "high" },
  ];
  for (const span of bad) {
    const { fetchImpl } = fakeService({ spansFor: () => ({ noharm: [span] }) });
    const { outcomes } = await client(fetchImpl).detect([{ key: "a", text: "Ana veio." }]);
    assert.equal(codeOf(outcomes.get("a")), "ner_contract", JSON.stringify(span));
  }
  const { fetchImpl } = fakeService({ spansFor: () => ({ bertimbau: [{ start: 1, end: 3, score: 0.9 }] }) });
  const { outcomes } = await client(fetchImpl).detect([{ key: "a", text: "😀 Ana" }]);
  assert.equal(codeOf(outcomes.get("a")), "ner_contract");
});

test("a score is optional but, when present, must be between 0 and 1", async () => {
  const { fetchImpl } = fakeService({ spansFor: () => ({ noharm: [{ start: 0, end: 3 }] }) });
  const { outcomes } = await client(fetchImpl).detect([{ key: "a", text: "Ana veio." }]);
  assert.ok(outcomes.get("a")?.ok);
});

test("HTTP failures map to fixed codes and never echo the body", async () => {
  const cases: Array<[number, string]> = [
    [503, "ner_busy"],
    [400, "ner_http"],
    [500, "ner_http"],
    [302, "ner_http"],
  ];
  for (const [status, code] of cases) {
    const { fetchImpl } = fakeService({
      reply: () => new Response(JSON.stringify({ error: "echo Zoelma Idenor" }), { status }),
    });
    const { outcomes } = await client(fetchImpl).detect([{ key: "a", text: "Zoelma Idenor veio." }]);
    assert.equal(codeOf(outcomes.get("a")), code, String(status));
  }
});

test("a refused connection or a timeout fails the batch with a fixed code and no message", async () => {
  const refused = (async () => {
    throw new TypeError("fetch failed: connect ECONNREFUSED http://ner.internal Zoelma");
  }) as typeof fetch;
  const first = await client(refused).detect([{ key: "a", text: "Zoelma veio." }]);
  assert.equal(codeOf(first.outcomes.get("a")), "ner_unavailable");

  const hanging = ((_url: unknown, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    })) as typeof fetch;
  const second = await createNerClient({
    baseUrl: "http://ner.internal:8080",
    authorizedRevisions: [REVISION],
    timeoutMs: 30,
    fetch: hanging,
  }).detect([{ key: "a", text: "Zoelma veio." }]);
  assert.equal(codeOf(second.outcomes.get("a")), "ner_timeout");
});

test("one failing batch does not hide the result of the others", async () => {
  const { fetchImpl } = fakeService({
    reply: (sent, call) =>
      call === 2
        ? new Response("{}", { status: 503 })
        : Response.json({
            version: 1,
            revision: REVISION,
            items: sent.body.items.map((item) => ({ id: item.id, models: { bertimbau: [], noharm: [] } })),
          }),
  });
  const items = Array.from({ length: 40 }, (_, index) => ({ key: `k${index}`, text: `texto ${index}` }));
  const { outcomes } = await client(fetchImpl).detect(items);
  assert.ok(outcomes.get("k0")?.ok);
  assert.equal(codeOf(outcomes.get("k39")), "ner_busy");
});

test("rejects duplicate caller keys instead of overwriting an outcome", async () => {
  const { fetchImpl } = fakeService();
  await assert.rejects(
    client(fetchImpl).detect([
      { key: "a", text: "um" },
      { key: "a", text: "dois" },
    ]),
    (error: unknown) => error instanceof PrivacyFailure && error.code === "ner_contract",
  );
});

test("reports the service revision that answered", async () => {
  const { fetchImpl } = fakeService();
  const result = await client(fetchImpl).detect([{ key: "a", text: "Ana veio." }]);
  assert.equal(result.revision, REVISION);
});

test("the service address must be a plain http(s) origin from the server configuration", () => {
  assert.equal(nerServiceUrl({ NER_SERVICE_URL: " http://soap-ehr-ner:8080/ " }), "http://soap-ehr-ner:8080");
  for (const value of [undefined, "", "   ", "ftp://x", "http://user:pass@x", "http://x/path", "http://x/path?q=1", "not a url"]) {
    assert.throws(
      () => nerServiceUrl({ NER_SERVICE_URL: value }),
      (error: unknown) => error instanceof PrivacyFailure && error.code === "ner_unconfigured",
      String(value),
    );
  }
});
