/**
 * Rule-based extractor of measurements written in the free text of an Objective section. Pure, no I/O.
 *
 * Deterministic: a value is returned only when the text matches a known shape, the number is technically possible and
 * the words around it do not say it is somebody else's, a target, or from another day. Anything else yields no fact,
 * never a guess, and is counted in `skipped`. The limits reject impossible numbers, not abnormal ones: a true extreme
 * stays. Offsets and `text` always refer to the original string, which is never normalized.
 */
import type { ExtractedKind, LabKind } from "./catalog";

export const VITALS_EXTRACTOR = "regex-vitals@4";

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

export type ScalarFact = FactBase & {
  kind: Exclude<ExtractedKind, LabKind | "blood_pressure">;
  value: number;
  unit: "%" | "/min" | "Cel" | "cm" | "kg" | "mg/dL";
};

export type VitalFact = BloodPressureFact | ScalarFact;

/**
 * Why something that looked like a measurement was left out: `ambiguous` (the label or unit admits another reading),
 * `context` (a target, another person, another day) or `implausible` (outside the technical limits).
 */
export type SkipReason = "ambiguous" | "context" | "implausible";
export type SkippedMeasurement = { kind: ExtractedKind; reason: SkipReason };

type Range = { min: number; max: number };
export type Span = { end: number; start: number };

export const NOT_WORD_BEFORE = String.raw`(?<![\p{L}\p{N}])`;
export const NOT_WORD_AFTER = String.raw`(?![\p{L}\p{N}])`;
const WHOLE_NUMBER_END = String.raw`(?!\d|[.,]\d)`; // "130x1234" and "130x85,5" are not pressures
const GAP = String.raw`\s{0,8}`; // bounded, so a long run of blanks cannot make the match quadratic
const NOT_A_RANGE = String.raw`(?!\s{0,8}(?:[-–—/x×]|a|até)\s{0,8}\d)`; // "80-100" is a range, not a reading

export function between(value: number, range: Range) {
  return value >= range.min && value <= range.max;
}

export function spanOf(match: RegExpMatchArray): Span {
  const start = match.index ?? 0;
  return { end: start + match[0].length, start };
}

export function overlaps(a: Span, b: Span) {
  return a.start < b.end && b.start < a.end;
}

const words = (...alternatives: string[]) => new RegExp(`${NOT_WORD_BEFORE}(?:${alternatives.join("|")})${NOT_WORD_AFTER}`, "iu");

/** Anywhere earlier in the sentence, or in the "...:" heading above it: the reading is from another day or place. */
const ELSEWHERE_RE = words(
  String.raw`em casa|domiciliar(?:es)?|no domic[íi]lio|mapa|mrpa|ontem|anteontem|di[áa]rio`,
  String.raw`[úu]ltim[ao]s?\s+(?:consulta|aferi[çc][ãa]o|visita|medida|registro)s?`,
  String.raw`(?:consulta|visita|medida|registro|valor(?:es)?)\s+(?:anterior(?:es)?|passad[ao])|anteriormente`,
  String.raw`controles?\s+(?:glic[êe]mic|press[óo]ric)[oa]s?`,
);
const DATED_LINE_RE = /^\s*(?:em\s+|dia\s+)?\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\s*[:,–-]/iu; // "12/03: PA 140x90"

/** Earlier in the same comma-separated clause: a target, another person, a report or an instruction. */
const NOT_THE_PATIENT_NOW_RE = words(
  String.raw`metas?|alvo|ideal|desejad[oa]|habitual|m[áa]xim[oa]|esfor[çc]o|ergom[ée]tric[oa]`,
  String.raw`m[ãa]e|pai|av[óôo]s?|irm[ãa]o?s?|filh[oa]s?|espos[oa]|marido|c[ôo]njuge|fet[oa]|fetal|placenta`,
  String.raw`refer\p{L}*|relat\p{L}*|inform\p{L}*|neg[ao]u?|traz|trouxe`,
  String.raw`manter|orient\p{L}*|solicit\p{L}*|(?<!-)se|caso|quando`, // "apresenta-se" is not a condition
  String.raw`pr[ée]vi[oa]s?|h[áa]\s+\d+\s+(?:dias?|semanas?|m[êe]s(?:es)?|anos?)|ao nascer|nascimento`,
  String.raw`perd\p{L}*|ganh\p{L}*|excesso|emagrec(?:e|imento)\p{L}*|engord\p{L}*|reduz\p{L}*|levant\p{L}*|carreg\p{L}*`,
  String.raw`queda|caiu|les[ãa]o|n[óo]dulo|tumor|(?:em|dia)\s+\d{1,2}\/\d{1,2}(?:\/\d{2,4})?`,
);

const RELATIVE = String.raw`(?:m[ãa]e|pai|irm[ãa]o?|filh[oa]|espos[oa]|marido)`;
/** Right after the reading: "PA 140x90 (última consulta)", "peso 80 kg em 12/03", "PA 120x80 como meta". */
const QUALIFIED_AFTER_RE = new RegExp(
  "^(?:" +
    String.raw`\s{0,8}[(\[,–-]?\s{0,8}(?:ontem|anteontem|em casa|domiciliar|no domic[íi]lio|(?:n[ao]\s+)?[úu]ltim[ao]\s+(?:consulta|aferi[çc][ãa]o|visita|medida)|(?:n[ao]\s+)?consulta\s+(?:anterior|passada))|` +
    String.raw`\s{0,8}[(\[–-]?\s{0,8}(?:h[áa]\s+\d+\s+(?:dias?|semanas?|m[êe]s(?:es)?|anos?)|anterior|pr[ée]vi[oa]|ao nascer|(?:em|dia)\s+\d{1,2}\/\d{1,2}|d[ao]\s+${RELATIVE}|(?:como\s+|é\s+a\s+)?(?:meta|alvo)(?!\s*[:=<>≤≥]?\s*\d))` +
    `)${NOT_WORD_AFTER}`,
  "iu",
);

const SENTENCE_END_RE = /[;\n]|[.!?](?=\s|$)/gu;
const CLAUSE_END_RE = /,(?!\d)|[();\n]|[.!?](?=\s|$)/gu;

function afterLast(text: string, separator: RegExp) {
  let from = 0;
  for (const match of text.matchAll(separator)) {
    from = spanOf(match).end;
  }
  return text.slice(from);
}

/** The nearest line above, in the same paragraph, that ends in ":" ("Controle domiciliar:"), or nothing. */
function headingAbove(before: string) {
  for (const line of before.split("\n").slice(0, -1).reverse()) {
    if (!line.trim()) {
      return "";
    }
    if (line.trimEnd().endsWith(":")) {
      return line;
    }
  }
  return "";
}

/** Whether the words around the span say this is not a reading of this patient in this encounter. */
function outOfContext(text: string, { end, start }: Span, veto?: RegExp) {
  const before = text.slice(0, start);
  const sentence = afterLast(before, SENTENCE_END_RE);
  const heading = headingAbove(before);
  return (
    ELSEWHERE_RE.test(sentence) ||
    ELSEWHERE_RE.test(heading) ||
    DATED_LINE_RE.test(sentence) ||
    NOT_THE_PATIENT_NOW_RE.test(afterLast(before, CLAUSE_END_RE)) ||
    QUALIFIED_AFTER_RE.test(text.slice(end, end + 80)) ||
    Boolean(veto && (veto.test(sentence) || veto.test(heading)))
  );
}

/** Heart rate and pressure right after these are the exam's, often from another day: "ECG (09/09/2026) FC 63bpm". */
const EXAM_RE = words("ecg|eletrocardiograma|holter|ecott?|ecocardiograma|ergom[ée]tric[oa]|polissonografia");

/** "PA BD 136/84 BE 132/82", "PA (direito) 164/92 (esquerdo:) 160/91". Arms only: a leg pressure is another measurement. */
const ARM = String.raw`(?:n?o?\s?(?:BD|BE|MSD|MSE)|\(?\s?(?:bra[çc]o\s+)?(?:direit|esquerd)[oa]\s?:?\s?\)?)\s?:?`;
const PRESSURE = String.raw`(\d{1,3})${GAP}[x×/]${GAP}(\d{1,3})${WHOLE_NUMBER_END}(?!\s{0,8}[-–—]\s{0,8}\d)(?:${GAP}([mc]m)\s?Hg${NOT_WORD_AFTER})?`;
const BLOOD_PRESSURE_LABEL = String.raw`(?:P\.?A\.?|press[aã]o(?:\s+arterial)?)`;
const OTHER_ARM_RE = new RegExp(String.raw`${NOT_WORD_BEFORE}${ARM}${GAP}${PRESSURE}`, "giu");
const PRESSURE_NAMED_RE = new RegExp(`${NOT_WORD_BEFORE}${BLOOD_PRESSURE_LABEL}${NOT_WORD_AFTER}`, "iu");
/** "PA 98/64mmHg 58bpm": the pulse the same device shows, written without a label. */
const PULSE_AFTER_PRESSURE_RE = /^\s{0,4},?\s{0,4}(\d{2,3})\s?bpm(?![\p{L}\p{N}])/iu;

const BLOOD_PRESSURE_RE = new RegExp(
  String.raw`${NOT_WORD_BEFORE}${BLOOD_PRESSURE_LABEL}${GAP}[:=]?${GAP}(?:${ARM}${GAP})?${PRESSURE}`,
  "giu",
);

const SYSTOLIC_RANGE = { min: 60, max: 300 };
const DIASTOLIC_RANGE = { min: 30, max: 200 };
const CMHG_SHORT_FORM_MAX = { systolic: 30, diastolic: 20 }; // "13x8" is how cmHg is usually written

function readBloodPressure(match: RegExpMatchArray) {
  const [, first, second, unit] = match;
  const written = { systolic: Number(first), diastolic: Number(second) };
  const inCentimetres = unit
    ? unit.toLowerCase() === "cm"
    : written.systolic <= CMHG_SHORT_FORM_MAX.systolic && written.diastolic <= CMHG_SHORT_FORM_MAX.diastolic;
  const factor = inCentimetres ? 10 : 1;
  const systolic = written.systolic * factor;
  const diastolic = written.diastolic * factor;
  const possible = between(systolic, SYSTOLIC_RANGE) && between(diastolic, DIASTOLIC_RANGE) && systolic > diastolic;
  return possible ? { diastolic, systolic } : null;
}

type ScalarRule = {
  kind: ScalarFact["kind"];
  pattern: RegExp;
  range: Range;
  /** The value in the canonical unit, or null when the way it is written admits more than one reading. */
  read?: (written: number, unit: string | undefined, digits: string) => number | null;
  unit: ScalarFact["unit"];
  /** Words earlier in the sentence that make this label mean something else. */
  veto?: RegExp;
};

/** Another quantity right after a number with no unit of its own: "peso 3 dias", "FC 80 %", "altura 35 mm". */
const NOT_ANOTHER_QUANTITY = String.raw`(?!\s{0,8}(?:%|mmhg|mmol|mm|ml|mg|mcg|ui|cm|kg|irpm|bpm|vezes|horas?|dias?|semanas?|m[eê]s|meses|anos?)${NOT_WORD_AFTER})`;

/** `label [:=] [de] number [unit]`. With `unitRequired`, a number without its unit does not match at all. */
function scalarPattern(input: { flags?: string; label: string; number: string; unitRequired?: boolean; units: string }) {
  const withUnit = String.raw`${GAP}(${input.units})${NOT_WORD_AFTER}${NOT_A_RANGE}`;
  const bare = String.raw`(?!${GAP}(?:${input.units})${NOT_WORD_AFTER})${NOT_ANOTHER_QUANTITY}${NOT_A_RANGE}`;
  return new RegExp(
    String.raw`${NOT_WORD_BEFORE}(?:${input.label})${GAP}[:=]?${GAP}(?:de\s{1,8})?(${input.number})${WHOLE_NUMBER_END}` +
      (input.unitRequired ? withUnit : `(?:${withUnit}|${bare})`),
    input.flags ?? "giu",
  );
}

const FREQUENCY = String.raw`freq(?:u[êe]ncia|\.)?\s+`;
const PER_MINUTE = String.raw`\/\s?min(?:uto)?`;
const BREATHS = String.raw`irpm|ipm|mrpm|rpm|inc(?:urs[õo]es)?(?:\s+respirat[óo]rias)?(?:\s*\/\s*min(?:uto)?|\s+por\s+minuto)|${PER_MINUTE}`;
const CENTIMETRES = String.raw`cm|cent[íi]metros?`;
const CIRCUMFERENCE = String.raw`(?:circunfer[êe]ncia|circ\.?|per[íi]metro|c\.)\s*(?:d[ae]\s+)?`;
const CELSIUS = String.raw`[°ºo]\s?C|graus(?:\s+(?:C|Celsius))?|C`;
const O2 = String.raw`(?:o[2₂]|oxig[êe]nio)`;
const SATURATION = String.raw`satura[çc][ãa]o`;
const TWO_OR_THREE_DIGITS = String.raw`\d{2,3}(?:[.,]\d)?`;

const HEART_RATE_RANGE = { min: 20, max: 300 };
const RESPIRATORY_RANGE = { min: 4, max: 150 };
const SATURATION_RANGE = { min: 30, max: 100 };
const TRUNK_RANGE = { min: 40, max: 250 }; // below it, "CA 3 cm" is far more likely a tumour than an abdomen
const TEMPERATURE_RANGE = { min: 25, max: 45 };
const BODY_TEMPERATURE_WITHOUT_UNIT_MIN = 34; // "temperatura 25" with no unit may be the room's

const VENTILATOR_RE = words(String.raw`vmi?|vni|ventila\p{L}*|vcv|pcv|psv|programad[oa]`);
const BLOOD_GAS_RE = words(String.raw`gasometria|venos[ao]|pao[2₂]|sao[2₂]`);

function readHeight(written: number, unit: string | undefined, digits: string) {
  const hasDecimals = /[.,]/.test(digits);
  const inCentimetres = Math.round(written * 1000) / 10; // read as metres; 1.1 * 100 is not 110 in floating point
  if (unit) {
    // "1 m" alone may be the start of "1 m e 67"
    return unit.toLowerCase().startsWith("c") ? written : hasDecimals ? inCentimetres : null;
  }
  if (hasDecimals) {
    return between(written, { min: 1, max: 2.5 }) ? inCentimetres : between(written, { min: 100, max: 250 }) ? written : null; // "Alt 1,67", "Alt 171,5"
  }
  return between(written, { min: 100, max: 250 }) ? written : null; // "Alt 167"; "altura 95" could be anything
}

const SCALAR_RULES: readonly ScalarRule[] = [
  {
    kind: "body_weight",
    pattern: scalarPattern({
      label: String.raw`(?<!(?:perda|perdeu|ganho|ganhou)(?:\s+de)?\s+)peso(?:\s+(?:atual|hoje|corporal|aferido))?`,
      number: String.raw`\d{1,6}(?:[.,]\d{1,3})?`,
      units: "kgs?|quilos?|gramas?|g",
    }),
    range: { min: 0.3, max: 400 },
    read: (written, unit) => (unit?.toLowerCase().startsWith("g") ? written / 1000 : written),
    unit: "kg",
  },
  {
    kind: "body_height",
    pattern: scalarPattern({
      label: String.raw`altura|estatura|alt\.?`,
      number: String.raw`\d{1,3}(?:[.,]\d{1,3})?`,
      units: `${CENTIMETRES}|metros?|mts?|m`,
    }),
    range: { min: 30, max: 250 },
    read: readHeight,
    unit: "cm",
  },
  {
    kind: "body_height", // "1m67"
    pattern: new RegExp(
      String.raw`${NOT_WORD_BEFORE}(?:altura|estatura|alt\.?)${GAP}[:=]?${GAP}(?:de\s{1,8})?([12]\s?m\s?\d{2})(?:\s?cm)?${NOT_WORD_AFTER}`,
      "giu",
    ),
    range: { min: 100, max: 250 },
    read: (_written, _unit, digits) => Number(digits.replace(/\D/g, "")),
    unit: "cm",
  },
  {
    kind: "heart_rate",
    pattern: scalarPattern({
      label: String.raw`fc|${FREQUENCY}card[íi]aca`,
      number: String.raw`\d{2,3}`,
      units: String.raw`bpm|bat(?:imentos)?(?:\s*\/\s*min(?:uto)?|\s+por\s+minuto)|${PER_MINUTE}`,
    }),
    range: HEART_RATE_RANGE,
    unit: "/min",
    veto: EXAM_RE,
  },
  {
    kind: "respiratory_rate", // "FR" is also the rheumatoid factor and "IR" insulin resistance: the unit is required
    pattern: scalarPattern({ label: "fr|ir", number: String.raw`\d{1,3}`, unitRequired: true, units: BREATHS }),
    range: RESPIRATORY_RANGE,
    unit: "/min",
    veto: VENTILATOR_RE,
  },
  {
    kind: "respiratory_rate",
    pattern: scalarPattern({ label: String.raw`${FREQUENCY}respirat[óo]ria`, number: String.raw`\d{1,3}`, units: BREATHS }),
    range: RESPIRATORY_RANGE,
    unit: "/min",
    veto: VENTILATOR_RE,
  },
  {
    kind: "oxygen_saturation",
    pattern: scalarPattern({
      label:
        String.raw`spo[2₂]|sato[2₂]|sat\.?\s+(?:de\s+)?${O2}|${SATURATION}\s+(?:de\s+)?${O2}` +
        String.raw`|${SATURATION}\s+perif[ée]rica(?:\s+de\s+${O2})?|oximetria(?:\s+de\s+pulso)?`,
      number: TWO_OR_THREE_DIGITS,
      units: "%",
    }),
    range: SATURATION_RANGE,
    unit: "%",
    veto: BLOOD_GAS_RE,
  },
  {
    kind: "oxygen_saturation", // "Sat 97%": without the sign it could be another saturation or a day of the week
    pattern: scalarPattern({ label: String.raw`sat\.?|${SATURATION}`, number: TWO_OR_THREE_DIGITS, unitRequired: true, units: "%" }),
    range: SATURATION_RANGE,
    unit: "%",
    veto: BLOOD_GAS_RE,
  },
  {
    kind: "waist_circumference",
    pattern: scalarPattern({ label: `${CIRCUMFERENCE}cintura`, number: TWO_OR_THREE_DIGITS, units: CENTIMETRES }),
    range: TRUNK_RANGE,
    unit: "cm",
  },
  {
    kind: "waist_circumference",
    pattern: scalarPattern({ label: "cintura", number: TWO_OR_THREE_DIGITS, unitRequired: true, units: CENTIMETRES }),
    range: TRUNK_RANGE,
    unit: "cm",
  },
  {
    // "CC 89cm CA 97cm": side by side in the notes, so CC is the waist. Same care as CA: upper case and with its unit.
    kind: "waist_circumference",
    pattern: scalarPattern({ flags: "gu", label: "CC", number: TWO_OR_THREE_DIGITS, unitRequired: true, units: "cm|CM" }),
    range: TRUNK_RANGE,
    unit: "cm",
  },
  {
    kind: "abdominal_circumference",
    pattern: scalarPattern({ label: String.raw`${CIRCUMFERENCE}abd(?:ominal|\.)?`, number: TWO_OR_THREE_DIGITS, units: CENTIMETRES }),
    range: TRUNK_RANGE,
    unit: "cm",
  },
  {
    // "CA 102 cm". The unit is required because "CA 125" and "CA 15-3" are tumour markers and CA is also carcinoma;
    // upper case only, because "ca." is "about".
    kind: "abdominal_circumference",
    pattern: scalarPattern({ flags: "gu", label: "CA", number: TWO_OR_THREE_DIGITS, unitRequired: true, units: "cm|CM" }),
    range: TRUNK_RANGE,
    unit: "cm",
  },
  {
    kind: "body_temperature", // always axillary here; one that names another site (oral, retal, timpânica) is not read
    pattern: scalarPattern({
      label: String.raw`temperatura(?:\s+(?:corporal|axilar))?|temp\.?(?:\s+ax(?:ilar|\.)?)?|t\.?\s?ax(?:ilar|\.)?`,
      number: String.raw`\d{2}(?:[.,]\d{1,2})?`,
      units: CELSIUS,
    }),
    range: TEMPERATURE_RANGE,
    read: (written, unit) => (unit || written >= BODY_TEMPERATURE_WITHOUT_UNIT_MIN ? written : null),
    unit: "Cel",
  },
  {
    kind: "body_temperature", // "T 36,5 °C"; T alone is also a vertebra, a stage and a hormone
    pattern: scalarPattern({ label: "t", number: String.raw`\d{2}(?:[.,]\d{1,2})?`, unitRequired: true, units: CELSIUS }),
    range: TEMPERATURE_RANGE,
    unit: "Cel",
  },
  {
    kind: "capillary_glucose",
    pattern: new RegExp(
      scalarPattern({
        label: String.raw`(?:hgt|hemoglicoteste|dextro|glic(?:emia|ose)\s+capilar)(?:\s+(?:p[óo]s[\s-]?prandial|(?:em\s+|de\s+)?jejum))?`,
        number: String.raw`\d{2,3}`,
        units: String.raw`mg\s?\/\s?dl`,
      }).source + String.raw`(?!\s{0,8},\s{1,8}\d{2,3}${NOT_WORD_AFTER})`, // "HGT 110, 130, 150" is a diary, not today's reading
      "giu",
    ),
    range: { min: 20, max: 600 },
    unit: "mg/dL",
  },
];

/** Shapes the rules deliberately refuse, so that the reports show how often the missing unit or site costs a reading. */
const AMBIGUOUS_SHAPES: ReadonlyArray<{ kind: ExtractedKind; pattern: RegExp }> = [
  { kind: "respiratory_rate", pattern: new RegExp(String.raw`${NOT_WORD_BEFORE}fr${GAP}[:=]?${GAP}\d{1,3}${WHOLE_NUMBER_END}`, "giu") },
  { kind: "oxygen_saturation", pattern: new RegExp(String.raw`${NOT_WORD_BEFORE}sat\.?${GAP}[:=]?${GAP}\d{2,3}${WHOLE_NUMBER_END}`, "giu") },
  { kind: "abdominal_circumference", pattern: new RegExp(String.raw`${NOT_WORD_BEFORE}CA${GAP}[:=]?${GAP}\d{2,3}${WHOLE_NUMBER_END}`, "gu") },
  { kind: "waist_circumference", pattern: new RegExp(String.raw`${NOT_WORD_BEFORE}(?:CC|cintura)${GAP}[:=]?${GAP}\d{2,3}${WHOLE_NUMBER_END}`, "gu") },
];

/** Everything measured in `text`, in the order it appears, and what was seen but left out. */
export function readVitals(text: string): { facts: VitalFact[]; skipped: SkippedMeasurement[] } {
  const facts: VitalFact[] = [];
  const skipped: Array<SkippedMeasurement & Span> = [];
  const skip = (kind: ExtractedKind, reason: SkipReason, span: Span) => skipped.push({ kind, reason, ...span });
  const base = (match: RegExpMatchArray): FactBase => ({ ...spanOf(match), extractor: VITALS_EXTRACTOR, text: match[0] });

  // the other arm counts only in a sentence that already named the pressure
  const otherArm = [...text.matchAll(OTHER_ARM_RE)].filter((match) => PRESSURE_NAMED_RE.test(afterLast(text.slice(0, match.index), SENTENCE_END_RE)));
  for (const match of [...text.matchAll(BLOOD_PRESSURE_RE), ...otherArm]) {
    if (facts.some((fact) => overlaps(fact, spanOf(match)))) {
      continue;
    }
    const pair = readBloodPressure(match);
    if (!pair) {
      skip("blood_pressure", "implausible", spanOf(match));
    } else if (outOfContext(text, spanOf(match), EXAM_RE)) {
      skip("blood_pressure", "context", spanOf(match));
    } else {
      facts.push({ kind: "blood_pressure", ...pair, unit: "mm[Hg]", ...base(match) });
      const { end } = spanOf(match);
      const pulse = PULSE_AFTER_PRESSURE_RE.exec(text.slice(end, end + 24));
      if (pulse && between(Number(pulse[1]), HEART_RATE_RANGE)) {
        const start = end + pulse[0].indexOf(pulse[1]!);
        const span = { end: end + pulse[0].length, start };
        facts.push({ ...span, extractor: VITALS_EXTRACTOR, kind: "heart_rate", text: text.slice(span.start, span.end), unit: "/min", value: Number(pulse[1]) });
      }
    }
  }

  for (const rule of SCALAR_RULES) {
    for (const match of text.matchAll(rule.pattern)) {
      if (facts.some((fact) => overlaps(fact, spanOf(match)))) {
        continue; // "circunferência da cintura 98 cm" also matches the shorter "cintura 98 cm": one reading, not two
      }
      const [, digits, unit] = match;
      const written = Number(digits.replace(",", "."));
      const value = rule.read ? rule.read(written, unit, digits) : written;
      if (value === null) {
        skip(rule.kind, "ambiguous", spanOf(match));
      } else if (!between(value, rule.range)) {
        skip(rule.kind, "implausible", spanOf(match));
      } else if (outOfContext(text, spanOf(match), rule.veto)) {
        skip(rule.kind, "context", spanOf(match));
      } else {
        facts.push({ kind: rule.kind, unit: rule.unit, value, ...base(match) });
      }
    }
  }

  for (const { kind, pattern } of AMBIGUOUS_SHAPES) {
    for (const match of text.matchAll(pattern)) {
      if (!skipped.some((item) => overlaps(item, spanOf(match)))) {
        skip(kind, "ambiguous", spanOf(match));
      }
    }
  }

  return {
    facts: facts.sort((a, b) => a.start - b.start),
    // one shape can match two rules ("1 m 67"): what became a fact was not left out
    skipped: skipped.filter((item) => !facts.some((fact) => overlaps(fact, item))).map(({ kind, reason }) => ({ kind, reason })),
  };
}

/** The measurements found in `text`, in the order they appear. */
export function extractVitals(text: string): VitalFact[] {
  return readVitals(text).facts;
}
