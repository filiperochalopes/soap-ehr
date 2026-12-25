/**
 * Hygiene for clinical text that leaves the server for a model or an export. Pure, no I/O.
 *
 * Two layers, in this order:
 * 1. patterns for identifiers that have a shape (CPF, CNS, phone, e-mail) -> `[REMOVIDO]`;
 * 2. the names of this record (the patient's and the registered contacts') -> `[PACIENTE]` and
 *    `[CONTATO]`, matched by whole word, ignoring case, accents, no-break spaces and invisible
 *    characters; and their dotted initials ("R.V.T.", "R. Trindade").
 *
 * Names of people who are not in the record (a colleague, a neighbour) are NOT detected here.
 */
import { normalizePatientName } from "../patient-name-match";

const EMAIL_RE = /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g;
const CPF_RE = /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g;
const CNS_RE = /(?<!\d)[1-9]\d{2}[ .]?\d{4}[ .]?\d{4}[ .]?\d{4}(?!\d)/g;
const PHONE_RE = /(?<!\d)(?:\+?55[\s.-]?)?(?:\(?\d{2}\)?[\s.-]?)?\d{4,5}[\s.-]?\d{4}(?!\d)/g;

const MIN_NAME_WORD_LENGTH = 3;
const INVISIBLE_RE = /[\u200B-\u200D\u2060\uFEFF\u00AD]/;

export type RecordNames = {
  /** One name, or several when cadastros of the same person were merged. */
  patientName?: string | readonly string[] | null;
  contactNames?: readonly string[];
};

type Label = "[PACIENTE]" | "[CONTATO]";
type Dictionary = { initials: Map<string, Label>; words: Map<string, Label> };

/** Two or more capitals with dots: "R.V.T.", "R. V. T". Without dots they would be HAS, IAM or MAS. */
const INITIALS_RE = /(?<![\p{L}\p{N}.])\p{Lu}(?:\.[ \u00A0]?\p{Lu})+(?:\.|(?![\p{L}\p{N}]))/gu;
/** A patient called Paulo Araújo still has "P.A. 130x85": as a label before ":" or a number, these are not a person. */
const CLINICAL_INITIALS = new Set(["ap", "fc", "fr", "hda", "hf", "hma", "hpp", "pa"]);

function nameWords(name: string | null | undefined): string[] {
  return normalizePatientName(name)
    .split(" ")
    .filter((word) => word.length >= MIN_NAME_WORD_LENGTH);
}

/** "Rosângela Varela de Trindade": rvt, rt and rv, and each letter alone, which only counts next to a name. */
function nameInitials(name: string | null | undefined): string[] {
  const letters = normalizePatientName(name)
    .split(" ")
    .map((word) => word.slice(0, 1))
    .filter(Boolean);
  return letters.length < 2 ? letters : [letters.join(""), letters[0]! + letters.at(-1)!, letters[0]! + letters[1]!, ...letters];
}

function buildDictionary(names: RecordNames): Dictionary {
  const dictionary: Dictionary = { initials: new Map(), words: new Map() };
  const add = (name: string, label: Label) => {
    for (const word of nameWords(name)) {
      dictionary.words.set(word, label);
    }
    for (const initials of nameInitials(name)) {
      dictionary.initials.set(initials, label);
    }
  };
  for (const contact of names.contactNames ?? []) {
    add(contact, "[CONTATO]");
  }
  const patientNames = typeof names.patientName === "string" ? [names.patientName] : (names.patientName ?? []);
  for (const patientName of patientNames) {
    add(patientName, "[PACIENTE]"); // the patient wins when a surname is shared
  }
  return dictionary;
}

/** Lower-cased text without accents, invisible characters or odd spaces, with each kept character's source range. */
function fold(text: string) {
  let folded = "";
  const starts: number[] = [];
  const ends: number[] = [];
  let index = 0;

  for (const char of text) {
    const start = index;
    index += char.length;
    const base = INVISIBLE_RE.test(char) ? "" : char.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

    if (!base) {
      if (ends.length) {
        ends[ends.length - 1] = index; // a dropped mark or invisible character belongs to the letter before it
      }
      continue;
    }

    const out = /\s/.test(char) ? " " : base;
    for (let unit = 0; unit < out.length; unit += 1) {
      folded += out[unit];
      starts.push(start);
      ends.push(index);
    }
  }

  return { folded, starts, ends };
}

export type LabelledSpan = { start: number; end: number; label: string };

/** Ranges of identifiers with a fixed shape (CPF, CNS, phone, e-mail), in the coordinates of `text`. */
export function findPatternSpans(text: string): LabelledSpan[] {
  const spans: LabelledSpan[] = [];
  for (const pattern of [EMAIL_RE, CPF_RE, CNS_RE, PHONE_RE]) {
    for (const match of text.matchAll(pattern)) {
      spans.push({ start: match.index, end: match.index + match[0].length, label: "[REMOVIDO]" });
    }
  }
  return spans;
}

/** Ranges of the record's own names, in the coordinates of `text`. */
export function findRecordNameSpans(text: string, names: RecordNames): LabelledSpan[] {
  return recordNameHits(text, buildDictionary(names));
}

type Hit = { start: number; end: number; label: Label };

function initialsHits(text: string, initials: Dictionary["initials"]): Hit[] {
  const hits: Hit[] = [];
  for (const match of text.matchAll(INITIALS_RE)) {
    const letters = normalizePatientName(match[0].replace(/[^\p{L}]/gu, ""));
    const label = initials.get(letters);
    const end = match.index + match[0].length;
    if (label && !(CLINICAL_INITIALS.has(letters) && /^\s*[:\d]/.test(text.slice(end)))) {
      hits.push({ start: match.index, end, label });
    }
  }
  return hits;
}

/** "R. Trindade" and "Rosângela T.": the lone initial goes with the name it touches. */
function withLoneInitials(text: string, hit: Hit, initials: Dictionary["initials"]): Hit {
  const known = (letter: string | undefined) => letter !== undefined && initials.has(normalizePatientName(letter));
  const before = /(?<![\p{L}\p{N}.])(\p{Lu})\.[ \u00A0]?$/u.exec(text.slice(0, hit.start));
  const after = /^[ \u00A0](\p{Lu})\.(?![ \u00A0]?\p{L}\.)/u.exec(text.slice(hit.end));
  return {
    end: known(after?.[1]) ? hit.end + after![0].length : hit.end,
    label: hit.label,
    start: known(before?.[1]) ? before!.index : hit.start,
  };
}

function recordNameHits(text: string, dictionary: Dictionary): Hit[] {
  if (!dictionary.words.size && !dictionary.initials.size) {
    return [];
  }

  const { folded, starts, ends } = fold(text);
  const found = initialsHits(text, dictionary.initials);
  for (const match of folded.matchAll(/[a-z0-9]+/g)) {
    const label = dictionary.words.get(match[0]);
    if (label) {
      const word = { start: starts[match.index]!, end: ends[match.index + match[0].length - 1]!, label };
      found.push(withLoneInitials(text, word, dictionary.initials));
    }
  }

  const hits: Hit[] = [];
  for (const { start, end, label } of found.sort((left, right) => left.start - right.start)) {
    const previous = hits.at(-1);
    if (previous && (start < previous.end || (previous.label === label && /^\s*$/.test(text.slice(previous.end, start))))) {
      previous.end = Math.max(previous.end, end); // "Marina Almeida" becomes one placeholder
    } else {
      hits.push({ start, end, label });
    }
  }

  return hits;
}

function replaceRecordNames(text: string, dictionary: Dictionary): string {
  let result = text;
  for (const hit of recordNameHits(text, dictionary).reverse()) {
    result = result.slice(0, hit.start) + hit.label + result.slice(hit.end);
  }
  return result;
}

export function scrubClinicalText(value: string, names: RecordNames = {}): string {
  const withoutPatterns = value
    .replace(EMAIL_RE, "[REMOVIDO]")
    .replace(CPF_RE, "[REMOVIDO]")
    .replace(CNS_RE, "[REMOVIDO]")
    .replace(PHONE_RE, "[REMOVIDO]");

  return replaceRecordNames(withoutPatterns, buildDictionary(names)).trim();
}
