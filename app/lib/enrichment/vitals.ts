/**
 * Rule-based extractor of vital signs written in the free text of an Objective section. Pure, no I/O.
 *
 * Deterministic first (roadmap v0.4): a value is returned only when the text matches a known shape and the
 * number is physiologically plausible. Anything else yields no fact, never a guess. Offsets and `text` always
 * refer to the original string, which is never normalized.
 */

export const VITALS_EXTRACTOR = "regex-vitals@1";

type FactBase = {
  /** Start of the snippet in the original text. */
  start: number;
  /** End (exclusive) of the snippet in the original text. */
  end: number;
  /** The snippet exactly as written. */
  text: string;
  extractor: typeof VITALS_EXTRACTOR;
};

export type BloodPressureFact = FactBase & {
  kind: "blood_pressure";
  systolic: number;
  diastolic: number;
  unit: "mm[Hg]";
};

export type BodyWeightFact = FactBase & {
  kind: "body_weight";
  value: number;
  unit: "kg";
};

export type VitalFact = BloodPressureFact | BodyWeightFact;

const NOT_WORD_BEFORE = String.raw`(?<![\p{L}\p{N}])`;
const NOT_WORD_AFTER = String.raw`(?![\p{L}\p{N}])`;
const WHOLE_NUMBER_END = String.raw`(?!\d|[.,]\d)`; // "130x1234" and "130x85,5" are not pressures

const BLOOD_PRESSURE_RE = new RegExp(
  String.raw`${NOT_WORD_BEFORE}(?:P\.?A\.?|press[aã]o(?:\s+arterial)?)\s*[:=]?\s*` +
    String.raw`(\d{1,3})\s*[x×/]\s*(\d{1,3})${WHOLE_NUMBER_END}` +
    String.raw`(?:\s*([mc]m)\s?Hg${NOT_WORD_AFTER})?`,
  "giu",
);

const SYSTOLIC_RANGE = { min: 60, max: 300 };
const DIASTOLIC_RANGE = { min: 30, max: 200 };
const CMHG_SHORT_FORM_MAX = { systolic: 30, diastolic: 20 }; // "13x8" is how cmHg is usually written

function between(value: number, range: { min: number; max: number }) {
  return value >= range.min && value <= range.max;
}

function locate(match: RegExpMatchArray): FactBase {
  const start = match.index ?? 0;
  return { start, end: start + match[0].length, text: match[0], extractor: VITALS_EXTRACTOR };
}

function extractBloodPressure(text: string): BloodPressureFact[] {
  const facts: BloodPressureFact[] = [];
  for (const match of text.matchAll(BLOOD_PRESSURE_RE)) {
    const [, first, second, unit] = match;
    const written = { systolic: Number(first), diastolic: Number(second) };
    const inCentimetres = unit
      ? unit.toLowerCase() === "cm"
      : written.systolic <= CMHG_SHORT_FORM_MAX.systolic && written.diastolic <= CMHG_SHORT_FORM_MAX.diastolic;
    const factor = inCentimetres ? 10 : 1;
    const systolic = written.systolic * factor;
    const diastolic = written.diastolic * factor;

    if (!between(systolic, SYSTOLIC_RANGE) || !between(diastolic, DIASTOLIC_RANGE) || systolic <= diastolic) {
      continue;
    }

    facts.push({ kind: "blood_pressure", systolic, diastolic, unit: "mm[Hg]", ...locate(match) });
  }
  return facts;
}

const NOT_A_WEIGHT_UNIT = String.raw`(?!\s*(?:%|dia|semana|mes|ano))`; // "peso 3 dias" is not a weight

const BODY_WEIGHT_RE = new RegExp(
  String.raw`(?<!(?:perda|perdeu|ganho|ganhou)(?:\s+de)?\s+)${NOT_WORD_BEFORE}peso\s*[:=]?\s*(?:de\s+)?` +
    String.raw`(\d{1,6}(?:[.,]\d{1,3})?)${WHOLE_NUMBER_END}` +
    String.raw`(?:\s*(kgs?|quilos?|gramas?|g)${NOT_WORD_AFTER}|${NOT_A_WEIGHT_UNIT})`,
  "giu",
);

const KILOGRAM_RANGE = { min: 0.3, max: 400 };

function extractBodyWeight(text: string): BodyWeightFact[] {
  const facts: BodyWeightFact[] = [];
  for (const match of text.matchAll(BODY_WEIGHT_RE)) {
    const [, number, unit] = match;
    const written = Number(number.replace(",", "."));
    const value = unit?.toLowerCase().startsWith("g") ? written / 1000 : written;

    if (!between(value, KILOGRAM_RANGE)) {
      continue;
    }

    facts.push({ kind: "body_weight", value, unit: "kg", ...locate(match) });
  }
  return facts;
}

/** Vital signs found in `text`, in the order they appear. */
export function extractVitals(text: string): VitalFact[] {
  return [...extractBloodPressure(text), ...extractBodyWeight(text)].sort((a, b) => a.start - b.start);
}
