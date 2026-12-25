/**
 * Builds the protected OMOP note of one composition. Pure, no I/O.
 *
 * Titles are never carried over: a SOAP title embeds the patient's name and a narrative title is free text. A section
 * keeps only its type (S/O/A/P, or N for narrative) and its protected text. The note text is the sections joined by a
 * blank line, and `omop.x_note_section` records where each one starts and ends in THAT final text, in UTF-16 units, so
 * nothing ever depends on a delimiter that a patient could have typed.
 */
import { compositionNarrativeSections, type EhrComposition } from "../../app/lib/ehr/rm";
import { SOAP_NODE_IDS, SOAP_TEMPLATE_ID } from "../../app/lib/ehr/templates/soap";
import { PrivacyFailure, type PrivacyFailureCode } from "../../app/lib/privacy/failure";
import type { NerOutcome } from "../../app/lib/privacy/ner-client.server";
import { protectClinicalText } from "../../app/lib/privacy/protect";
import type { RecordNames } from "../../app/lib/privacy/scrub";

export type NoteSectionType = "S" | "O" | "A" | "P" | "N";
export type NoteSection = { type: NoteSectionType; text: string };

const SOAP_TYPE_BY_NODE: Record<string, NoteSectionType> = {
  [SOAP_NODE_IDS.subjective]: "S",
  [SOAP_NODE_IDS.objective]: "O",
  [SOAP_NODE_IDS.assessment]: "A",
  [SOAP_NODE_IDS.plan]: "P",
};

export function noteSections(content: EhrComposition, templateId: string): NoteSection[] {
  return compositionNarrativeSections(content)
    .filter((section) => section.text.trim() !== "")
    .map((section) => ({
      type: templateId === SOAP_TEMPLATE_ID ? (SOAP_TYPE_BY_NODE[section.nodeId] ?? "N") : "N",
      text: section.text,
    }));
}

/** A controlled label, never the stored title (which carries the patient's name). */
export function noteTitle(templateId: string) {
  return templateId === SOAP_TEMPLATE_ID ? "SOAP" : "Narrativa";
}

export type ProtectedSections = { ok: true; sections: NoteSection[] } | { ok: false; code: PrivacyFailureCode };

/** All sections or none: one section without a usable answer blocks the whole composition. */
export function protectSections(
  sections: readonly NoteSection[],
  names: RecordNames,
  outcomes: readonly NerOutcome[],
): ProtectedSections {
  const protectedSections: NoteSection[] = [];
  for (const [index, section] of sections.entries()) {
    const outcome = outcomes[index];
    if (!outcome) {
      return { ok: false, code: "incomplete_detection" };
    }
    if (!outcome.ok) {
      return { ok: false, code: outcome.code };
    }
    try {
      protectedSections.push({ type: section.type, text: protectClinicalText(section.text, { names, detections: outcome.detections }) });
    } catch (error) {
      return { ok: false, code: error instanceof PrivacyFailure ? error.code : "incomplete_detection" };
    }
  }
  return { ok: true, sections: protectedSections };
}

export type AssembledNote = {
  text: string;
  sections: Array<{ ordinal: number; type: NoteSectionType; start: number; end: number }>;
};

const SEPARATOR = "\n\n";

export function assembleNote(sections: readonly NoteSection[]): AssembledNote {
  let text = "";
  const located = sections.map((section, index) => {
    if (index > 0) {
      text += SEPARATOR;
    }
    const start = text.length;
    text += section.text;
    return { ordinal: index + 1, type: section.type, start, end: text.length };
  });
  return { text, sections: located };
}
