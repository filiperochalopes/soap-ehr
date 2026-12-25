/**
 * Rehydration: turns the codes an agent wrote (`@R...`) into "Full Name (age)".
 *
 * Pure: the patient lookup is injected. It runs where the finished report is delivered, never
 * inside the agent, so the names never reach a model.
 *
 * What counts as a mention: exactly a code, with no letter, digit or underscore glued before the `@`
 * or after the code. Everything else in the text is copied as it came.
 */
import { agentAge } from "./agent-identity";
import { AGENT_REFERENCE_PATTERN } from "./agent-reference";

/** Different patients one text may mention. A report has a handful; a big list is an enumeration attempt. */
export const MAX_DISTINCT_MENTIONS = 100;

export class RehydrateInputError extends Error {}

export type RehydrationPatient = { name: string; birthDate: Date | string | null };

/** Finds the patient a code points to (a merged cadastro answers as its survivor); null when unknown, expired or inactive. */
export type RehydrationLookup = (code: string) => Promise<RehydrationPatient | null>;

export type RehydrationResult = {
  texto: string;
  /** Mentions replaced with a name. */
  mencoes: number;
  /** Codes that did not resolve, each listed once; their mentions stay in the text marked `[não encontrado]`. */
  nao_encontradas: string[];
};

const MENTION_RE = new RegExp(String.raw`(?<![\p{L}\p{N}_])${AGENT_REFERENCE_PATTERN}(?![\p{L}\p{N}_])`, "gu");

export async function rehydrateMentions(
  text: string,
  find: RehydrationLookup,
  options?: { now?: Date | string; timeZone?: string },
): Promise<RehydrationResult> {
  const found = [...text.matchAll(MENTION_RE)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
    code: match[0],
  }));

  const codes = [...new Set(found.map((mention) => mention.code))];
  if (codes.length > MAX_DISTINCT_MENTIONS) {
    throw new RehydrateInputError(`O texto cita mais de ${MAX_DISTINCT_MENTIONS} pacientes diferentes.`);
  }

  const patients = new Map(await Promise.all(codes.map(async (code) => [code, await find(code)] as const)));

  let output = "";
  let cursor = 0;
  let replaced = 0;
  for (const mention of found) {
    const patient = patients.get(mention.code) ?? null;
    output += text.slice(cursor, mention.start);
    if (patient) {
      const age = agentAge(patient.birthDate, options);
      output += age ? `${patient.name} (${age})` : patient.name;
      replaced += 1;
    } else {
      output += `${mention.code} [não encontrado]`;
    }
    cursor = mention.end;
  }
  output += text.slice(cursor);

  return {
    texto: output,
    mencoes: replaced,
    nao_encontradas: codes.filter((code) => !patients.get(code)).sort(),
  };
}
