/**
 * Rule-based extractor of blood test results written in an Objective section. Pure, no I/O.
 *
 * A result is read only inside a dated laboratory block, "Lab (12/03/2026) Hb 13,6 ... LDL 97", which goes on until
 * another kind of exam starts. Its date is the one written there, never the encounter's: a result without a date yields
 * nothing. Same principles as vitals.ts: what admits two readings is left out and counted, limits reject the impossible
 * and not the abnormal, and offsets refer to the original text.
 */
import { archetypeOf, LAB_KINDS, type LabKind } from "./catalog";
import { between, NOT_WORD_AFTER, NOT_WORD_BEFORE, overlaps, spanOf, type SkippedMeasurement, type Span } from "./vitals";

export const LABS_EXTRACTOR = "regex-labs@2";

export type LabFact = Span & {
  /** Date written in the note, `YYYY-MM-DD`. */
  date: string;
  extractor: typeof LABS_EXTRACTOR;
  kind: LabKind;
  text: string;
  unit: string;
  value: number;
};

type LabRule = {
  /** Labels, as regular expression source. Case-insensitive unless `exactCase`. */
  label: string;
  exactCase?: boolean;
  /** Also measured in urine, so it is not read after a urinalysis heading. */
  inUrine?: boolean;
  range: { max: number; min: number };
  read?: (digits: string, unit: string | undefined) => number | null;
  /** Written units that mean the canonical one of the catalog. No unit at all is accepted: that is how notes are written. */
  units: string;
};

const PER_VOLUME = String.raw`\/\s?(?:mm[³3]|[µμu]l|mcl)`;
const MG_DL = String.raw`mg\s?\/\s?dl`;
const U_L = String.raw`u(?:i)?\s?\/\s?l`;
const NG_ML = String.raw`ng\s?\/\s?ml`;
const PG_ML = String.raw`pg\s?\/\s?ml`;
const MEQ_L = String.raw`m(?:[Ee]q|mol)\s?\/\s?[Ll]`; // its rules are case-sensitive

const decimal = (digits: string) => Number(digits.replace(",", "."));

/** Cell counts, in thousands per microlitre: "5260", "7.300/µL", "218 mil", "271000/mm³". */
function thousands(digits: string, unit: string | undefined) {
  if (/^mil/i.test(unit ?? "")) {
    return decimal(digits);
  }
  const grouped = /^\d{1,3}\.\d{3}$/.test(digits);
  const count = grouped ? Number(digits.replace(".", "")) : Number(digits);
  return Number.isInteger(count) && count >= 1000 ? count / 1000 : null; // "leuco 13" does not say thousands
}

/** "Plaquetas 273" can only be thousands: nobody has 273 platelets per microlitre and an outpatient blood count. */
function plateletCount(digits: string, unit: string | undefined) {
  return !unit && /^\d{2,3}$/.test(digits) && Number(digits) >= 50 ? Number(digits) : thousands(digits, unit);
}

const COUNT_UNITS = String.raw`mil(?:\s?${PER_VOLUME})?|${PER_VOLUME}`;
/** Never D2, whose digit would also be read as the value: "Vitamina D2 28". */
const VITAMIN_D =
  String.raw`25\s?-?\s?\(?oh\)?[\s-]{0,2}(?:vit(?:amina|\.)?\s?)?d(?!2(?!\d))3?|vit(?:amina|\.)?\s?d(?!2(?!\d))3?(?:\s?-\s?oh(?:\s?-\s?25)?|\s?\(?25\s?-?\s?oh\)?|\s+total)?|vit(?:amina|\.)?\s25\s?-?\s?oh|d3`;

const RULES: Record<LabKind, LabRule> = {
  hba1c: { label: "hba1?c|hb1a?c|hemoglobina\\s+glicad[ao]", range: { max: 20, min: 3 }, units: "%" },
  blood_glucose: {
    inUrine: true,
    // in a tolerance test it is not a fasting glucose
    label: String.raw`(?<!(?:totg|ttog|gtt|curva\s+glic[êe]mica)[^.;\n]{0,20})gli(?:cose|cemia|c\.?)(?:\s+(?:de|em)\s+jejum)?`,
    range: { max: 1500, min: 20 },
    units: MG_DL,
  },
  total_cholesterol: { label: "ct|col(?:esterol|\\.)?\\s+total", range: { max: 1000, min: 40 }, units: MG_DL },
  hdl_cholesterol: { label: String.raw`(?<!n[aã]o[\s-]{1,3})hdl(?:-c)?`, range: { max: 200, min: 5 }, units: MG_DL },
  ldl_cholesterol: { label: "ldl(?:-c)?", range: { max: 800, min: 5 }, units: MG_DL },
  triglycerides: { label: "tg|triglicer[íi]d(?:eo|io)s?", range: { max: 6000, min: 15 }, units: MG_DL },
  creatinine: { inUrine: true, label: "cr|creatinina", range: { max: 30, min: 0.1 }, units: MG_DL },
  urea: { inUrine: true, label: "ur|ur[ée]ia", range: { max: 500, min: 3 }, units: MG_DL },
  sodium: { exactCase: true, inUrine: true, label: "Na|[Ss][óo]dio", range: { max: 200, min: 90 }, units: MEQ_L },
  potassium: { exactCase: true, inUrine: true, label: "K|[Pp]ot[áa]ssio", range: { max: 12, min: 1.5 }, units: MEQ_L },
  uric_acid: { inUrine: true, label: "au|[áa]cido\\s+[úu]rico", range: { max: 25, min: 0.5 }, units: MG_DL },
  ast: { label: "tgo|ast", range: { max: 20000, min: 2 }, units: U_L },
  alt: { label: "tgp|alt", range: { max: 20000, min: 2 }, units: U_L },
  ggt: { label: "ggt|gama\\s?-?\\s?gt", range: { max: 10000, min: 2 }, units: U_L },
  tsh: { label: "tsh", range: { max: 500, min: 0.001 }, units: String.raw`[mµμu]{1,2}(?:ui|iu)\s?\/\s?m?l` },
  free_t4: { label: "t4\\s?l(?:ivre|\\.)?", range: { max: 10, min: 0.05 }, units: String.raw`ng\s?\/\s?dl` },
  hemoglobin: { inUrine: true, label: "hb|hemoglobina", range: { max: 27, min: 2 }, units: String.raw`g\s?\/\s?dl` },
  hematocrit: { label: "ht|hct|hemat[óo]crito", range: { max: 70, min: 7 }, units: "%" },
  mcv: { label: "vcm", range: { max: 160, min: 40 }, units: "fl" },
  leukocytes: { inUrine: true, label: "leuc(?:o|[óo]citos)?", range: { max: 600, min: 0.1 }, read: thousands, units: COUNT_UNITS },
  platelets: { label: "plaq(?:uetas)?", range: { max: 3000, min: 1 }, read: plateletCount, units: COUNT_UNITS },
  ferritin: { label: "ferr(?:itina)?", range: { max: 100000, min: 1 }, units: NG_ML },
  vitamin_b12: { label: "(?:vit(?:amina|\\.)?\\s?)?b12", range: { max: 10000, min: 30 }, units: PG_ML },
  vitamin_d: { label: VITAMIN_D, range: { max: 300, min: 2 }, units: NG_ML },
  psa_total: { label: String.raw`(?<!%\s?)(?:tpsa|psa(?:\s+t(?:otal)?)?)`, range: { max: 10000, min: 0.001 }, units: NG_ML },
};

/** `label [:=] number [unit]`; group 3 is a unit that is not one of ours ("T4L 11,3 pg/mL", "glicose 95%"). */
const PATTERNS = LAB_KINDS.map((kind) => {
  const rule = RULES[kind];
  const source =
    String.raw`${NOT_WORD_BEFORE}(?<!-)(?:${rule.label})(?!\p{L})\s{0,4}[:=]?\s{0,4}(\d{1,7}(?:[.,]\d{1,3})?)(?!\d|[.,]\d|,\s\d(?![\d.,/])|\s?[/x×]\s?\d|\s?-?\s?oh)` +
    String.raw`(?:\s{0,3}(${rule.units})(?![\p{L}\p{N}/])|\s{0,3}(%|[\p{L}µμ]{1,5}\s?\/\s?[\p{L}\p{N}³]{1,6}|\/\s?[\p{L}]{1,6}))?`;
  return { kind, pattern: new RegExp(source, rule.exactCase ? "gu" : "giu"), rule };
});

const DATE = String.raw`(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})(?!\d)`;
/** Only a header with nothing but a date in its brackets moves the block to another day: "(anterior 09/02/2025: 6,1%)" does not. */
const HEADER_RE = new RegExp(
  String.raw`${NOT_WORD_BEFORE}(?:(?<lab>(?:exames?\s+)?laborat(?:[óo]rio|oria(?:l|is))|lab)` +
    String.raw`|(?<other>mapa|mrpa|holter|ecg|eletrocardiograma|ecott?|ecocardiograma|usgtv|us[gb]|ultrass(?:om|onografia)s?|doppler|tc|tomografia|rnm?|rm|resson[âa]ncia` +
    String.raw`|rx|raio-?x|radiografias?|eda|endoscopia|colonoscopia|mamografia|mmg|densitometria|citopatol[óo]gico|an[áa]to?mo\s?-?patol[óo]gico|anatomopatol[óo]gico` +
    String.raw`|bi[óo]psia|cistoscopia|urodin[âa]mica|teste\s+ergom[ée]trico|bioimped[âa]ncia))${NOT_WORD_AFTER}` +
    String.raw`(?:\s{0,3}(?:de\s+)?\(?\s?${DATE}\s?\)?)?|\(\s?${DATE}\s?\)`,
  "giu",
);
const URINE_RE = new RegExp(`${NOT_WORD_BEFORE}(?:eas|urin[aá]ri[oa]s?|urina|sum[áa]rio)${NOT_WORD_AFTER}`, "giu");

/** A real calendar date as `YYYY-MM-DD`, or null. */
function isoDate(day: string, month: string, year: string) {
  const full = year.length === 2 ? 2000 + Number(year) : Number(year);
  const date = new Date(Date.UTC(full, Number(month) - 1, Number(day)));
  return full >= 1990 && date.getUTCMonth() === Number(month) - 1 && date.getUTCDate() === Number(day) ? date.toISOString().slice(0, 10) : null;
}

type Block = Span & { date: string | null };

/** The stretches of the text that hold blood tests, each with its date, or null when it was not written. */
function labBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let open: Block | null = null;
  const close = (end: number) => {
    if (open) {
      blocks.push({ ...open, end });
    }
    open = null;
  };
  for (const match of text.matchAll(HEADER_RE)) {
    const { end, start } = spanOf(match);
    const groups = match.slice(3).filter((group) => group !== undefined);
    // "... cultura negativa (21/09/2026). Hb 14,2": that date closes what came before, and the next one is unknown
    const closesSentence = !match.groups?.lab && /^\s?[.;,]/.test(text.slice(end, end + 2));
    const date = groups.length === 3 && !closesSentence ? isoDate(groups[0]!, groups[1]!, groups[2]!) : null;
    if (match.groups?.other) {
      close(start);
    } else if (match.groups?.lab || open) {
      close(start); // a second date inside the block starts another one
      open = { date, end: text.length, start: end };
    }
  }
  close(text.length);
  return blocks;
}

/** Every dated result in `text`, in the order it appears. `encounterDate` refuses results from the future. */
export function readLabs(text: string, encounterDate: string): { facts: LabFact[]; skipped: SkippedMeasurement[] } {
  const found: LabFact[] = [];
  const skipped: SkippedMeasurement[] = [];
  for (const block of labBlocks(text)) {
    const body = text.slice(block.start, block.end);
    const urine = body.search(URINE_RE);
    for (const { kind, pattern, rule } of PATTERNS) {
      for (const match of body.matchAll(pattern)) {
        const local = spanOf(match);
        const span = { end: block.start + local.end, start: block.start + local.start };
        const [, digits, unit, foreignUnit] = match;
        const value = foreignUnit ? null : (rule.read ?? decimal)(digits!, unit);
        if (rule.inUrine && urine >= 0 && local.start > urine) {
          skipped.push({ kind, reason: "context" });
        } else if (value === null) {
          skipped.push({ kind, reason: "ambiguous" });
        } else if (!between(value, rule.range)) {
          skipped.push({ kind, reason: "implausible" });
        } else if (!block.date || block.date > encounterDate) {
          skipped.push({ kind, reason: "context" });
        } else if (!found.some((fact) => overlaps(fact, span))) {
          found.push({ ...span, date: block.date, extractor: LABS_EXTRACTOR, kind, text: text.slice(span.start, span.end), unit: archetypeOf(kind).values[0]!.unit, value });
        }
      }
    }
  }

  // the same test twice on one day: once if the values agree, not at all if they do not
  const sameTest = (a: LabFact, b: LabFact) => a.kind === b.kind && a.date === b.date;
  const facts = found.filter((fact, index) => {
    const twins = found.filter((other) => sameTest(fact, other));
    if (twins.some((twin) => twin.value !== fact.value)) {
      skipped.push({ kind: fact.kind, reason: "ambiguous" });
      return false;
    }
    return found.findIndex((other) => sameTest(fact, other)) === index;
  });
  return { facts: facts.sort((a, b) => a.start - b.start), skipped };
}
