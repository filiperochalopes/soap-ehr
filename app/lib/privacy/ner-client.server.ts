/**
 * Server-only client of the internal person-name service (`ner/`, contract in `ner/README.md`).
 *
 * It sends text and nothing else: ids are ephemeral per batch (`"0"`, `"1"`, ...), so no clinical id, cadastro,
 * credential or cookie ever reaches the service. Everything that comes back is checked against what was sent, and
 * anything that does not match is a failed outcome for the affected texts, never an empty detection. Callers must
 * block a text whose outcome failed (fail closed); this module never falls back to "regex only".
 */
import { PrivacyFailure, type PrivacyFailureCode } from "./failure";
import type { ModelSpan, NerDetections } from "./protect";

/** The service answers `contract` 1; a different version is not understood. */
const CONTRACT_VERSION = 1;
/** Service + model builds this app accepts. Add a revision only in a reviewed change, together with the policy version. */
export const AUTHORIZED_NER_REVISIONS: readonly string[] = ["ef09d4a1c6d32337"];

export type NerLimits = { maxItems: number; maxTextChars: number; maxTotalChars: number; maxBodyBytes: number };
const SERVICE_LIMITS: NerLimits = { maxItems: 32, maxTextChars: 20_000, maxTotalChars: 100_000, maxBodyBytes: 1_000_000 };
const DEFAULT_TIMEOUT_MS = 10_000;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/; // the service cannot answer these

export type NerItem = { key: string; text: string };
export type NerOutcome = { ok: true; detections: NerDetections } | { ok: false; code: PrivacyFailureCode };
export type NerResult = { revision: string | null; outcomes: Map<string, NerOutcome> };

export type NerClientConfig = {
  baseUrl: string;
  authorizedRevisions: readonly string[];
  timeoutMs?: number;
  limits?: Partial<NerLimits>;
  fetch?: typeof fetch;
};

/** The service address comes from the server configuration only, and only as a plain http(s) origin. */
export function nerServiceUrl(env: Record<string, string | undefined> = process.env): string {
  const raw = env.NER_SERVICE_URL?.trim();
  if (!raw) {
    throw new PrivacyFailure("ner_unconfigured");
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new PrivacyFailure("ner_unconfigured");
  }
  const plain = url.pathname === "/" && !url.search && !url.hash && !url.username && !url.password;
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !plain) {
    throw new PrivacyFailure("ner_unconfigured");
  }
  return url.origin;
}

export function createNerClientFromEnvironment(env: Record<string, string | undefined> = process.env) {
  return createNerClient({ baseUrl: nerServiceUrl(env), authorizedRevisions: AUTHORIZED_NER_REVISIONS });
}

class BatchFailure extends Error {
  constructor(readonly code: PrivacyFailureCode) {
    super(code);
  }
}

function validSpan(text: string, span: unknown): span is ModelSpan {
  if (!span || typeof span !== "object") {
    return false;
  }
  const { start, end, score } = span as Record<string, unknown>;
  if (!Number.isInteger(start) || !Number.isInteger(end)) {
    return false;
  }
  const from = start as number;
  const to = end as number;
  if (from < 0 || to <= from || to > text.length) {
    return false;
  }
  const splits = (index: number) =>
    index > 0 &&
    index < text.length &&
    text.charCodeAt(index - 1) >= 0xd800 &&
    text.charCodeAt(index - 1) <= 0xdbff &&
    text.charCodeAt(index) >= 0xdc00 &&
    text.charCodeAt(index) <= 0xdfff;
  if (splits(from) || splits(to)) {
    return false;
  }
  return score === undefined || (typeof score === "number" && score >= 0 && score <= 1);
}

function readModelList(text: string, list: unknown): ModelSpan[] {
  if (!Array.isArray(list)) {
    throw new BatchFailure("ner_contract");
  }
  return list.map((span) => {
    if (!validSpan(text, span)) {
      throw new BatchFailure("ner_contract");
    }
    return span.score === undefined ? { start: span.start, end: span.end } : { start: span.start, end: span.end, score: span.score };
  });
}

export function createNerClient(config: NerClientConfig) {
  const limits = { ...SERVICE_LIMITS, ...config.limits };
  const fetchImpl = config.fetch ?? fetch;
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const endpoint = `${config.baseUrl.replace(/\/+$/, "")}/v1/detect`;

  const bodyOf = (texts: string[]) => JSON.stringify({ items: texts.map((text, index) => ({ id: String(index), text })) });
  const bytesOf = (texts: string[]) => Buffer.byteLength(bodyOf(texts), "utf8");

  function plan(texts: Array<{ key: string; text: string }>) {
    const batches: Array<Array<{ key: string; text: string }>> = [];
    let current: Array<{ key: string; text: string }> = [];
    let chars = 0;
    for (const item of texts) {
      const candidate = [...current, item];
      const fits =
        candidate.length <= limits.maxItems &&
        chars + item.text.length <= limits.maxTotalChars &&
        bytesOf(candidate.map((entry) => entry.text)) <= limits.maxBodyBytes;
      if (!fits && current.length) {
        batches.push(current);
        current = [];
        chars = 0;
      }
      current.push(item);
      chars += item.text.length;
    }
    if (current.length) {
      batches.push(current);
    }
    return batches;
  }

  async function post(texts: string[]): Promise<unknown> {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    try {
      const response = await fetchImpl(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: bodyOf(texts),
        redirect: "error",
        signal: controller.signal,
      });
      if (response.status === 503) {
        throw new BatchFailure("ner_busy");
      }
      if (!response.ok) {
        throw new BatchFailure("ner_http");
      }
      try {
        return await response.json();
      } catch {
        throw new BatchFailure(timedOut ? "ner_timeout" : "ner_contract");
      }
    } catch (error) {
      if (error instanceof BatchFailure) {
        throw error;
      }
      throw new BatchFailure(timedOut ? "ner_timeout" : "ner_unavailable");
    } finally {
      clearTimeout(timer);
    }
  }

  function readAnswer(answer: unknown, texts: string[]) {
    if (!answer || typeof answer !== "object") {
      throw new BatchFailure("ner_contract");
    }
    const { version, revision, items } = answer as Record<string, unknown>;
    if (version !== CONTRACT_VERSION || typeof revision !== "string" || !config.authorizedRevisions.includes(revision)) {
      throw new BatchFailure("ner_contract");
    }
    if (!Array.isArray(items) || items.length !== texts.length) {
      throw new BatchFailure("ner_contract");
    }
    const byId = new Map<string, NerDetections>();
    for (const item of items) {
      const { id, models } = (item ?? {}) as Record<string, unknown>;
      if (typeof id !== "string" || byId.has(id) || !/^\d+$/.test(id) || Number(id) >= texts.length) {
        throw new BatchFailure("ner_contract");
      }
      if (!models || typeof models !== "object") {
        throw new BatchFailure("ner_contract");
      }
      const text = texts[Number(id)];
      const { bertimbau, noharm } = models as Record<string, unknown>;
      byId.set(id, { bertimbau: readModelList(text, bertimbau), noharm: readModelList(text, noharm) });
    }
    return { revision, byId };
  }

  async function detect(items: readonly NerItem[]): Promise<NerResult> {
    const keys = new Set<string>();
    for (const item of items) {
      if (keys.has(item.key)) {
        throw new PrivacyFailure("ner_contract");
      }
      keys.add(item.key);
    }

    const outcomes = new Map<string, NerOutcome>();
    const sendable: Array<{ key: string; text: string }> = [];
    for (const item of items) {
      if (item.text.length > limits.maxTextChars) {
        outcomes.set(item.key, { ok: false, code: "text_too_long" });
      } else if (LONE_SURROGATE.test(item.text)) {
        outcomes.set(item.key, { ok: false, code: "invalid_text" });
      } else if (item.text.trim() === "") {
        outcomes.set(item.key, { ok: true, detections: { bertimbau: [], noharm: [] } });
      } else {
        sendable.push(item);
      }
    }

    let revision: string | null = null;
    for (const batch of plan(sendable)) {
      const texts = batch.map((entry) => entry.text);
      try {
        const answer = readAnswer(await post(texts), texts);
        if (revision !== null && answer.revision !== revision) {
          throw new BatchFailure("ner_contract"); // one run, one service build
        }
        revision = answer.revision;
        batch.forEach((entry, index) => {
          outcomes.set(entry.key, { ok: true, detections: answer.byId.get(String(index)) as NerDetections });
        });
      } catch (error) {
        const code = error instanceof BatchFailure ? error.code : "ner_unavailable";
        for (const entry of batch) {
          outcomes.set(entry.key, { ok: false, code });
        }
      }
    }
    return { revision, outcomes };
  }

  return { detect };
}
