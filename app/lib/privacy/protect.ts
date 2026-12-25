/**
 * Version 2 of the person-name protection policy: one pure function over one text. No I/O.
 *
 * The policy is deliberately the conservative one, "doubt protects":
 * 1. identifiers with a shape (CPF, CNS, phone, e-mail) -> `[REMOVIDO]`; full dates (numeric, ISO, spelled out) -> `[DATA]`;
 * 2. the record's own names and initials (patient, merged cadastros, contacts) -> `[PACIENTE]` / `[CONTATO]`;
 * 3. every range that EITHER NER model tagged as a person, widened to whole words -> `[PESSOA]`;
 * 4. the capitalised name written after a social-name cue ("nome social", "prefere ser chamada de") -> `[PESSOA]`. The
 *    registration has no field for it, and the models miss it more than other names.
 * Every range is found in the coordinates of the original text and the ranges are united before anything is
 * replaced. There are no clinical exceptions yet: an exception enters only with its reason, counter-example,
 * aggregate evidence and a negative test (docs/plano-v0.4.md, 4.2), and bumps `PRIVACY_POLICY_VERSION`.
 *
 * Incomplete or malformed detections never mean "no name": they raise `PrivacyFailure` and the caller blocks the text.
 */
import { PrivacyFailure } from "./failure";
import { findPatternSpans, findRecordNameSpans, type LabelledSpan, type RecordNames } from "./scrub";

/** Part of every invalidation hash: change it whenever a rule, a list or a placeholder changes. */
export const PRIVACY_POLICY_VERSION = "union-v2";

/** The placeholders this policy writes. Anything that checks protected output must look past them. */
export const PLACEHOLDER_PATTERN = /\[(?:REMOVIDO|DATA|PACIENTE|CONTATO|PESSOA)\]/g;

export type ModelSpan = { start: number; end: number; score?: number };
export type NerDetections = { bertimbau: readonly ModelSpan[]; noharm: readonly ModelSpan[] };

const PERSON_LABEL = "[PESSOA]";
const DATE_LABEL = "[DATA]";
/** Lower wins when ranges of different labels overlap. */
const PRECEDENCE: Record<string, number> = {
  "[REMOVIDO]": 0,
  [DATE_LABEL]: 1,
  "[PACIENTE]": 2,
  "[CONTATO]": 3,
  [PERSON_LABEL]: 4,
};
const MODEL_KEYS = ["bertimbau", "noharm"] as const;
const WORD_CHAR = /[\p{L}\p{N}\p{M}]/u;

const MONTH = "(?:janeiro|fevereiro|mar[çc]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)";
/** Full dates only: "12/03" alone stays, because "PA 13/8" is a pressure, not a day. */
const DATE_PATTERNS = [
  /(?<!\d)\d{1,2}[/.-]\d{1,2}[/.-](?:\d{4}|\d{2})(?!\d)/g,
  /(?<!\d)\d{4}[/.-]\d{1,2}[/.-]\d{1,2}(?!\d)/g,
  new RegExp(`(?<!\\d)\\d{1,2}\\s*[ºo°]?\\s+de\\s+${MONTH}(?:\\s+de\\s+\\d{2,4})?`, "giu"),
  new RegExp(`${MONTH}\\s+de\\s+\\d{4}`, "giu"),
];

function findDateSpans(text: string): LabelledSpan[] {
  const spans: LabelledSpan[] = [];
  for (const pattern of DATE_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      spans.push({ start: match.index, end: match.index + match[0].length, label: DATE_LABEL });
    }
  }
  return spans;
}

const SOCIAL_NAME_CUE = String.raw`(?:(?:[Nn]ome [Ss]ocial|NOME SOCIAL)\s*(?:[:–-]\s*)?(?:é\s+)?|(?:[Pp]refere|[Qq]uer|[Gg]osta de|[Dd]eseja)\s+ser\s+chamad[oa]\s+(?:de|por)\s+)`;
const CAPITALISED = String.raw`\p{Lu}[\p{L}\p{M}'-]+`;
const SOCIAL_NAME_RE = new RegExp(`(?<=${SOCIAL_NAME_CUE})${CAPITALISED}(?:\\s+(?:d[aeo]s?\\s+)?${CAPITALISED}){0,3}`, "gu");

function findSocialNameSpans(text: string): LabelledSpan[] {
  return [...text.matchAll(SOCIAL_NAME_RE)].map((match) => ({ start: match.index, end: match.index + match[0].length, label: PERSON_LABEL }));
}

function codePointBefore(text: string, index: number) {
  const low = text.charCodeAt(index - 1);
  if (low >= 0xdc00 && low <= 0xdfff && index >= 2) {
    const high = text.charCodeAt(index - 2);
    if (high >= 0xd800 && high <= 0xdbff) {
      return String.fromCodePoint(text.codePointAt(index - 2) as number);
    }
  }
  return text[index - 1];
}

function codePointAfter(text: string, index: number) {
  return String.fromCodePoint(text.codePointAt(index) as number);
}

function splitsSurrogatePair(text: string, index: number) {
  if (index <= 0 || index >= text.length) {
    return false;
  }
  const before = text.charCodeAt(index - 1);
  const after = text.charCodeAt(index);
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
}

function validModelSpan(text: string, span: ModelSpan) {
  const { start, end } = span;
  return (
    Number.isInteger(start) &&
    Number.isInteger(end) &&
    start >= 0 &&
    end > start &&
    end <= text.length &&
    !splitsSurrogatePair(text, start) &&
    !splitsSurrogatePair(text, end)
  );
}

function widenToWord(text: string, span: ModelSpan): LabelledSpan {
  let { start, end } = span;
  while (start > 0 && WORD_CHAR.test(codePointBefore(text, start))) {
    start -= codePointBefore(text, start).length;
  }
  while (end < text.length && WORD_CHAR.test(codePointAfter(text, end))) {
    end += codePointAfter(text, end).length;
  }
  return { start, end, label: PERSON_LABEL };
}

function modelSpans(text: string, detections: NerDetections): LabelledSpan[] {
  const spans: LabelledSpan[] = [];
  for (const key of MODEL_KEYS) {
    const list = (detections as Partial<Record<string, unknown>> | null | undefined)?.[key];
    if (!Array.isArray(list)) {
      throw new PrivacyFailure("incomplete_detection");
    }
    for (const span of list as ModelSpan[]) {
      if (!span || !validModelSpan(text, span)) {
        throw new PrivacyFailure("invalid_span");
      }
      spans.push(widenToWord(text, span));
    }
  }
  return spans;
}

function unite(text: string, spans: LabelledSpan[]): LabelledSpan[] {
  const ordered = [...spans].sort((left, right) => left.start - right.start || right.end - left.end);
  const united: LabelledSpan[] = [];
  for (const span of ordered) {
    const current = united.at(-1);
    const touches =
      current &&
      (span.start < current.end ||
        (span.label === current.label && /^\s*$/.test(text.slice(current.end, span.start))));
    if (!current || !touches) {
      united.push({ ...span });
      continue;
    }
    current.end = Math.max(current.end, span.end);
    if (PRECEDENCE[span.label] < PRECEDENCE[current.label]) {
      current.label = span.label;
    }
  }
  return united;
}

export function protectClinicalText(
  text: string,
  options: { names?: RecordNames; detections: NerDetections },
): string {
  const spans = [
    ...findPatternSpans(text),
    ...findDateSpans(text),
    ...findRecordNameSpans(text, options.names ?? {}),
    ...findSocialNameSpans(text),
    ...modelSpans(text, options.detections),
  ];
  let result = "";
  let cursor = 0;
  for (const span of unite(text, spans)) {
    result += text.slice(cursor, span.start) + span.label;
    cursor = span.end;
  }
  return result + text.slice(cursor);
}
