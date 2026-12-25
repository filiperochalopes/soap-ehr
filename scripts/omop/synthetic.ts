/**
 * Synthetic clinical data for the ETL tests. Every name, number and text is invented. `SENTINELS` are the strings that
 * must never appear in anything the projection releases: tests sweep every output for each of them.
 */
import { compositionNarrativeSections, compositionSchema } from "../../app/lib/ehr/rm";
import { buildEnrichmentComposition, readEnrichmentComposition } from "../../app/lib/ehr/templates/enrichment.server";
import { buildNarrativeComposition } from "../../app/lib/ehr/templates/narrative";
import { buildSoapComposition, SOAP_NODE_IDS, SOAP_TEMPLATE_ID } from "../../app/lib/ehr/templates/soap";
import { planEnrichment } from "../../app/lib/enrichment/plan.server";
import { NARRATIVE_TEMPLATE_ID } from "../../app/lib/ehr/templates/narrative";
import { AUTHORIZED_NER_REVISIONS, type NerItem, type NerResult } from "../../app/lib/privacy/ner-client.server";
import type { IdentifiedNote, IdentifiedSnapshot } from "./snapshot";

export const THIRD_PARTY_NAMES = ["Zoelma Idenor", "Vilmar Tadeu"];

/** Whole strings and fragments of identifiers that a de-identified output must not contain. */
export const SENTINELS = [
  "Quintanilha",
  "Marina",
  "Almeida",
  "Rosalvo",
  "Tibúrcio",
  "Zoelma",
  "Idenor",
  "Vilmar",
  "Tadeu",
  "Bento",
  "Rocha",
  "91234",
  "5678",
  "123.456",
  "789-09",
  "12/03/2026",
  "Fantasma",
];

/**
 * The first sentinel in a dump of rows or a report. Random values are dropped first, because four digits do turn up by
 * chance in a UUID, a digest, an opaque numeric id or a fraction of a second. Any other text is searched as it is.
 */
export function findSentinel(dump: string) {
  const text = dump
    .replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi, "<uuid>")
    .replace(/\b[0-9a-f]{64}\b/gi, "<digest>")
    .replace(/(":\s?)-?\d+(?=[,}\s])/g, "$1<number>")
    .replace(/(\d{2}:\d{2}:\d{2})\.\d+/g, "$1");
  return SENTINELS.find((sentinel) => text.includes(sentinel));
}

const AT = (iso: string) => new Date(iso);

function soap(patientName: string, at: string, parts: { s?: string; o?: string; a?: string; p?: string }) {
  return buildSoapComposition({
    assessment: parts.a ?? "",
    authorId: 10,
    authorName: "Dra. Autora Sintética",
    encounteredAt: AT(at),
    objective: parts.o ?? "",
    patientName,
    plan: parts.p ?? "",
    subjective: parts.s ?? "",
  });
}

const FIRST_NOTE = {
  s: "Marina Quintanilha veio com a filha Zoelma Idenor. Contato (11) 91234-5678, CPF 123.456.789-09. Retorno marcado para 12/03/2026.\n\n## falso título\n\nSegue sem queixas 😀.",
  o: "PA 130x85 mmHg, FC 76 bpm, peso 72,5 kg.",
  a: "Hipertensão em controle.",
  p: "Manter conduta. O genro Vilmar Tadeu acompanha.",
};

/** What the real extractor makes of a note, in the shape the snapshot has it. */
export function enrichmentOf(note: IdentifiedNote): IdentifiedSnapshot["enrichments"][number] {
  const objective = compositionNarrativeSections(compositionSchema.parse(note.content)).find((section) => section.nodeId === SOAP_NODE_IDS.objective);
  const { measurements } = planEnrichment(
    { contentHash: note.contentHash, encounteredAt: note.encounteredAt, id: note.id, nodeId: SOAP_NODE_IDS.objective, text: objective?.text ?? "" },
    [],
    note.encounteredAt,
  );
  return {
    content: buildEnrichmentComposition({ composer: { id: 9, name: "Extração automática" }, encounteredAt: note.encounteredAt, measurements }),
    id: note.id.replace(/^0{8}/, "e0000000"),
    sourcePatientId: note.sourcePatientId,
  };
}

/** Adds a note with this Objective, already read, as if it had been saved. Returns its measurements. */
export function addNote(snapshot: IdentifiedSnapshot, input: { appointmentId?: number; at: string; n: number; objective: string; patientId: number }) {
  const note: IdentifiedNote = {
    appointmentId: input.appointmentId ?? null,
    content: soap("Paciente Sintética", input.at, { o: input.objective }),
    contentHash: String(input.n).padStart(64, "0"),
    encounteredAt: AT(input.at),
    id: `00000000-0000-4000-8000-${String(input.n).padStart(12, "0")}`,
    sourcePatientId: input.patientId,
    templateId: SOAP_TEMPLATE_ID,
  };
  const enrichment = enrichmentOf(note);
  snapshot.notes.push(note);
  snapshot.enrichments.push(enrichment);
  return readEnrichmentComposition(enrichment.content);
}

export function syntheticSnapshot(): IdentifiedSnapshot {
  const snapshot = notesOnly();
  const readable = snapshot.notes.filter((note) => note.templateId === SOAP_TEMPLATE_ID && compositionSchema.safeParse(note.content).success);
  return { ...snapshot, enrichments: readable.map(enrichmentOf) };
}

function notesOnly(): IdentifiedSnapshot {
  return {
    appointments: [
      { end: AT("2026-03-12T13:30:00Z"), id: 101, patientId: 1, start: AT("2026-03-12T13:00:00Z"), status: "fulfilled" },
      { end: AT("2027-01-10T13:30:00Z"), id: 102, patientId: 1, start: AT("2027-01-10T13:00:00Z"), status: "booked" },
      { end: AT("2026-04-01T13:30:00Z"), id: 103, patientId: 1, start: AT("2026-04-01T13:00:00Z"), status: "cancelled" },
      { end: AT("2026-05-02T14:00:00Z"), id: 104, patientId: 3, start: AT("2026-05-02T13:30:00Z"), status: "fulfilled" },
      { end: AT("2026-05-03T13:00:00Z"), id: 105, patientId: 3, start: AT("2026-05-03T14:00:00Z"), status: "fulfilled" },
    ],
    contacts: [{ name: "Rosalvo Tibúrcio", patientId: 1 }],
    enrichments: [],
    notes: [
      {
        appointmentId: 101,
        content: soap("Marina Q. Almeida", "2026-03-12T13:00:00Z", FIRST_NOTE),
        contentHash: "a".repeat(64),
        encounteredAt: AT("2026-03-12T13:00:00Z"),
        id: "00000000-0000-4000-8000-000000000001",
        sourcePatientId: 2, // the cadastro that was merged into patient 1
        templateId: SOAP_TEMPLATE_ID,
      },
      {
        appointmentId: null,
        content: soap("Marina Quintanilha", "2026-03-20T13:00:00Z", FIRST_NOTE), // the same text again, on another day
        contentHash: "b".repeat(64),
        encounteredAt: AT("2026-03-20T13:00:00Z"),
        id: "00000000-0000-4000-8000-000000000002",
        sourcePatientId: 1,
        templateId: SOAP_TEMPLATE_ID,
      },
      {
        appointmentId: null,
        content: buildNarrativeComposition({
          authorId: 10,
          authorName: "Dra. Autora Sintética",
          encounteredAt: AT("2026-04-02T13:00:00Z"),
          patientName: "Marina Quintanilha",
          sections: [
            { title: "Retorno de Marina Quintanilha", text: "Rosalvo trouxe os exames.\r\nSem alterações em 2026-04-02." },
            { title: "", text: "Segunda seção." },
          ],
          title: "Nota narrativa de Marina Quintanilha",
        }),
        contentHash: "c".repeat(64),
        encounteredAt: AT("2026-04-02T13:00:00Z"),
        id: "00000000-0000-4000-8000-000000000003",
        sourcePatientId: 1,
        templateId: NARRATIVE_TEMPLATE_ID,
      },
      {
        appointmentId: 104,
        content: soap("Bento Rocha", "2026-05-02T13:30:00Z", { s: "Bento Rocha em acompanhamento.", o: "Peso 9,1 kg." }),
        contentHash: "d".repeat(64),
        encounteredAt: AT("2026-05-02T13:30:00Z"),
        id: "00000000-0000-4000-8000-000000000004",
        sourcePatientId: 3,
        templateId: SOAP_TEMPLATE_ID,
      },
      {
        appointmentId: null,
        content: soap("Rascunho Fantasma", "2026-05-04T13:30:00Z", { s: "Texto do rascunho Fantasma." }),
        contentHash: "e".repeat(64),
        encounteredAt: AT("2026-05-04T13:30:00Z"),
        id: "00000000-0000-4000-8000-000000000005",
        sourcePatientId: 4,
        templateId: SOAP_TEMPLATE_ID,
      },
      {
        appointmentId: null,
        content: soap("Marina Quintanilha", "2026-05-05T13:30:00Z", { s: "   ", o: "\n" }),
        contentHash: "f".repeat(64),
        encounteredAt: AT("2026-05-05T13:30:00Z"),
        id: "00000000-0000-4000-8000-000000000006",
        sourcePatientId: 1,
        templateId: SOAP_TEMPLATE_ID,
      },
      {
        appointmentId: null,
        content: { not: "a composition" },
        contentHash: "9".repeat(64),
        encounteredAt: AT("2026-05-06T13:30:00Z"),
        id: "00000000-0000-4000-8000-000000000007",
        sourcePatientId: 1,
        templateId: SOAP_TEMPLATE_ID,
      },
    ],
    patients: [
      { active: true, birthDate: AT("1984-08-14T00:00:00Z"), gender: "female", id: 1, isDraft: false, mergedIntoPatientId: null, name: "Marina Quintanilha" },
      { active: true, birthDate: AT("1984-08-14T00:00:00Z"), gender: "female", id: 2, isDraft: false, mergedIntoPatientId: 1, name: "Marina Q. Almeida" },
      { active: true, birthDate: AT("2026-04-20T00:00:00Z"), gender: "male", id: 3, isDraft: false, mergedIntoPatientId: null, name: "Bento Rocha" },
      { active: true, birthDate: AT("1990-01-01T00:00:00Z"), gender: "other", id: 4, isDraft: true, mergedIntoPatientId: null, name: "Rascunho Fantasma" },
      { active: true, birthDate: null, gender: "unknown", id: 5, isDraft: false, mergedIntoPatientId: null, name: "Sem Nascimento" },
      { active: false, birthDate: AT("1970-02-02T00:00:00Z"), gender: "male", id: 6, isDraft: false, mergedIntoPatientId: null, name: "Inativo Removido" },
    ],
    reviews: [],
    snapshotAt: AT("2026-12-20T12:00:00Z"),
    timeZone: "America/Bahia",
  };
}

/** A stand-in for the NER service that "sees" the invented third-party names and nothing else. */
export function fakeDetect(options: { fail?: (item: NerItem) => string | null } = {}) {
  const calls: NerItem[][] = [];
  const detect = async (items: readonly NerItem[]): Promise<NerResult> => {
    calls.push([...items]);
    const outcomes: NerResult["outcomes"] = new Map();
    for (const item of items) {
      const code = options.fail?.(item);
      if (code) {
        outcomes.set(item.key, { ok: false, code: code as "ner_busy" });
        continue;
      }
      const spans = THIRD_PARTY_NAMES.flatMap((name) => {
        const found: Array<{ start: number; end: number; score: number }> = [];
        for (let from = item.text.indexOf(name); from !== -1; from = item.text.indexOf(name, from + 1)) {
          found.push({ start: from, end: from + name.length, score: 0.95 });
        }
        return found;
      });
      outcomes.set(item.key, { ok: true, detections: { bertimbau: spans, noharm: [] } });
    }
    return { outcomes, revision: AUTHORIZED_NER_REVISIONS[0] };
  };
  return { calls, detect };
}
