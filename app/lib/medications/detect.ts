/**
 * Finds lipid-lowering drugs in clinical text. Pure and deterministic: an exact catalog name is accepted, a
 * misspelled or ambiguous one becomes a question for the clinician. Whether the drug is in use is not decided here.
 */
import { KNOWN_DOSES_MG, LIPID_DRUGS, LOOKALIKES, type LipidDrug } from "./catalog";

export type DetectedMedication = {
  /** As typed in the note, with its dose. */
  written: string;
  ingredients: Array<{ name: string; doseMg: number | null }>;
};

export type MedicationQuestion = {
  written: string;
  candidates: Array<{ name: string; ingredients: string[] }>;
};

/** Folded written name -> catalog name chosen by the clinician, or null for "none of these". */
export type MedicationAnswers = Record<string, string | null>;

type Hit = { start: number; end: number; drug: LipidDrug };
type Doses = { values: number[]; hasUnit: boolean; end: number };

const FIXED_EZETIMIBE_MG = 10;
const MIN_FUZZY_LENGTH = 6;
const LONG_NAME_LENGTH = 9;

/** Lower case without accents, one output character per input character, so positions stay valid. */
export function foldText(text: string): string {
  let folded = "";
  for (let index = 0; index < text.length; index += 1) {
    folded += (text[index]!.normalize("NFD")[0] ?? " ").toLowerCase()[0];
  }
  return folded;
}

const BY_NAME = new Map(LIPID_DRUGS.map((drug) => [foldText(drug.name), drug]));
const LOOKALIKE_SET = new Set(LOOKALIKES);
const SUBSTANCES = new Set(Object.keys(KNOWN_DOSES_MG).map(foldText));
const EXACT_RE = new RegExp(
  `(?<![a-z0-9])(?:${[...BY_NAME.keys()].sort((a, b) => b.length - a.length).join("|")})(?![a-z0-9])`,
  "g",
);

/** Edit distance where swapping two neighbouring letters counts as one mistake. */
function distance(a: string, b: string): number {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j += 1) rows[0]![j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(rows[i - 1]![j]! + 1, rows[i]![j - 1]! + 1, rows[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, rows[i - 2]![j - 2]! + 1);
      rows[i]![j] = best;
    }
  }
  return rows[a.length]![b.length]!;
}

/** Closest catalog names within one mistake, or two in a long name; ties are all returned. */
export function closestNames(word: string): string[] {
  if (word.length < MIN_FUZZY_LENGTH) return [];
  const limit = word.length >= LONG_NAME_LENGTH ? 2 : 1;
  let best = limit;
  let names: string[] = [];
  for (const [name, drug] of BY_NAME) {
    if (drug.commonWord || name.length < MIN_FUZZY_LENGTH || Math.abs(name.length - word.length) > best) continue;
    const found = distance(word, name);
    if (found > best) continue;
    if (found < best) names = [];
    best = found;
    names.push(name);
  }
  return names;
}

const NUMBER = String.raw`\d{1,3}(?:[.,]\d{1,2})?`;
const DOSE_RE = new RegExp(
  String.raw`^[^\S\n]*[®:,(\-–]?[^\S\n]*(?:(?:calcica|sodica|micronizado|generico|cp|cps|comp|comprimidos?|caps?|capsulas?|de)\b\.?[^\S\n]*)*` +
    String.raw`(${NUMBER})[^\S\n]*(mg(?!\/dl))?(?:[^\S\n]*[/+][^\S\n]*(${NUMBER})(?![\d]|[^\S\n]*(?:x\b|h\b|\/))[^\S\n]*(mg)?)?`,
);
const NOT_A_DOSE_RE = /^[^\S\n]*(?:mg\/dl|x\b|h\b|vez|cp|comp|cap|cx|caixa|dia|sem|mes|ano|gota|\/|%|mcg|ug|g\b|ml|ui)/;

function readDoses(folded: string, from: number): Doses | null {
  const match = DOSE_RE.exec(folded.slice(from));
  if (!match) return null;
  const end = from + match[0].length;
  const hasUnit = Boolean(match[2] ?? match[4]);
  if (!hasUnit && NOT_A_DOSE_RE.test(folded.slice(end))) return null;
  const values = [match[1], match[3]].filter((value) => value !== undefined).map((value) => Number(value!.replace(",", ".")));
  return { values, hasUnit, end };
}

function assignDoses(drug: LipidDrug, doses: Doses | null): DetectedMedication["ingredients"] {
  const unknown = drug.ingredients.map((name) => ({ name, doseMg: null as number | null }));
  if (!doses || drug.otherClass) return unknown;

  if (drug.ingredients.length === 1) {
    const [name] = drug.ingredients;
    const [value] = doses.values;
    const known = KNOWN_DOSES_MG[name!]?.includes(value!) ?? false;
    return doses.values.length === 1 && (doses.hasUnit || known) ? [{ name: name!, doseMg: value! }] : unknown;
  }

  // Every combination here has ezetimibe, always 10 mg: the other value is the partner's, in any order.
  const rest = [...doses.values];
  const fixed = rest.indexOf(FIXED_EZETIMIBE_MG);
  if (rest.length !== 2 || fixed === -1) return unknown;
  rest.splice(fixed, 1);
  return drug.ingredients.map((name) => ({ name, doseMg: name === "ezetimiba" ? FIXED_EZETIMIBE_MG : rest[0]! }));
}

export function detectLipidDrugs(
  source: string,
  answers: MedicationAnswers = {},
): { medications: DetectedMedication[]; questions: MedicationQuestion[] } {
  const text = source.normalize("NFC");
  const folded = foldText(text);
  const hits: Hit[] = [];
  const questions = new Map<string, MedicationQuestion>();
  const taken: Array<[number, number]> = [];

  const settle = (start: number, end: number, names: string[]) => {
    taken.push([start, end]);
    const key = folded.slice(start, end);
    const answer = answers[key];
    if (answer === null) return;
    const chosen = answer === undefined ? undefined : names.find((name) => name === foldText(answer));
    if (chosen) {
      hits.push({ start, end, drug: BY_NAME.get(chosen)! });
    } else if (!questions.has(key)) {
      const candidates = names.map((name) => BY_NAME.get(name)!).map(({ name, ingredients }) => ({ name, ingredients }));
      questions.set(key, { written: text.slice(start, end), candidates });
    }
  };

  for (const match of folded.matchAll(EXACT_RE)) {
    const start = match.index;
    const end = start + match[0].length;
    const drug = BY_NAME.get(match[0])!;
    if (drug.commonWord && !readDoses(folded, end)?.hasUnit) continue;
    if (drug.alwaysAsk) {
      settle(start, end, [match[0]]);
    } else {
      taken.push([start, end]);
      hits.push({ start, end, drug });
    }
  }

  const words = [...folded.matchAll(/[a-z]+(?:-[a-z]+)*/g)].map((match) => ({ start: match.index, end: match.index + match[0].length }));
  for (const size of [2, 1]) {
    for (let index = 0; index + size <= words.length; index += 1) {
      const { start } = words[index]!;
      const { end } = words[index + size - 1]!;
      const written = folded.slice(start, end);
      if (size === 2 && !/^[a-z-]+ [a-z-]+$/.test(written)) continue;
      if (taken.some(([from, to]) => start < to && end > from) || LOOKALIKE_SET.has(written)) continue;
      const names = closestNames(written).filter((name) => name.includes(" ") === (size === 2));
      if (!names.length) continue;
      // A misspelled brand needs a dose next to it; a misspelled substance is long enough to stand alone.
      if (!names.some((name) => SUBSTANCES.has(name)) && !readDoses(folded, end)) continue;
      settle(start, end, names);
    }
  }

  hits.sort((a, b) => a.start - b.start);
  const medications = new Map<string, DetectedMedication>();
  for (let index = 0; index < hits.length; index += 1) {
    const hit = hits[index]!;
    const next = hits[index + 1];
    const doses = readDoses(folded, hit.end);
    const nextDoses = next && readDoses(folded, next.end);
    const pair =
      nextDoses?.values.length === 2 &&
      hit.drug.ingredients.length === 1 &&
      next!.drug.ingredients.length === 1 &&
      /^\s*(?:\+|\/|e|com)\s*$/.test(folded.slice(hit.end, next!.start));

    const items: DetectedMedication[] = pair
      ? [hit, next!].map((part, position) => ({
          written: text.slice(hit.start, nextDoses!.end).trim(),
          ingredients: [{ name: part.drug.ingredients[0]!, doseMg: nextDoses!.values[position]! }],
        }))
      : [{ written: text.slice(hit.start, doses?.end ?? hit.end).trim(), ingredients: assignDoses(hit.drug, doses) }];
    if (pair) index += 1;
    for (const item of items) {
      const key = JSON.stringify(item.ingredients);
      if (!medications.has(key)) medications.set(key, item);
    }
  }

  return { medications: [...medications.values()], questions: [...questions.values()] };
}
