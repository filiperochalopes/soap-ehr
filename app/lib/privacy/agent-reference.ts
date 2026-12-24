/**
 * The code an agent knows a patient by: `@R` and ten random characters, valid for two days and unrelated to the record
 * number. Pure. No vowels or look-alike characters, so it survives being copied by a model and never spells a word.
 */
import { randomInt } from "node:crypto";

const ALPHABET = "23456789BCDFGHJKMNPQRSTVWXYZ";
const LENGTH = 10;

export const AGENT_REFERENCE_PATTERN = `@R[${ALPHABET}]{${LENGTH}}`;
export const AGENT_REFERENCE_HOURS = 48;

export function newAgentReference(random: (max: number) => number = randomInt) {
  return `@R${Array.from({ length: LENGTH }, () => ALPHABET[random(ALPHABET.length)]).join("")}`;
}
