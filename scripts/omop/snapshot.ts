/**
 * The identified side of the ETL: what is read from the clinical record, with an explicit narrow `select` for every
 * model. Nothing here is ever written to `omop`; `build.ts` turns it into protected output and the writer only receives
 * that output (docs/plano-v0.4.md, 4.1: the writer never sees a Prisma object).
 */
import { ENRICHMENT_TEMPLATE_ID } from "../../app/lib/ehr/templates/enrichment.server";
import { NARRATIVE_TEMPLATE_ID } from "../../app/lib/ehr/templates/narrative";
import { SOAP_TEMPLATE_ID } from "../../app/lib/ehr/templates/soap";
import { prisma } from "../../app/lib/prisma.server";
import { getUiTimeZone } from "../../app/lib/settings.server";

export type IdentifiedPatient = {
  active: boolean;
  birthDate: Date | null;
  gender: string;
  id: number;
  isDraft: boolean;
  mergedIntoPatientId: number | null;
  name: string;
};
export type IdentifiedAppointment = { end: Date; id: number; patientId: number; start: Date; status: string };
export type IdentifiedNote = {
  appointmentId: number | null;
  contentHash: string;
  content: unknown;
  encounteredAt: Date;
  id: string;
  sourcePatientId: number;
  templateId: string;
};
export type IdentifiedSnapshot = {
  appointments: IdentifiedAppointment[];
  contacts: Array<{ name: string; patientId: number }>;
  /** The current enrichment of each note, oldest first: where its measurements are. */
  enrichments: Array<{ content: unknown; id: string; sourcePatientId: number }>;
  notes: IdentifiedNote[];
  patients: IdentifiedPatient[];
  reviews: Array<{ decidedAt: Date; decision: string; observationId: string; revision: number }>;
  snapshotAt: Date;
  timeZone: string;
};

/** One consistent read (REPEATABLE READ) of everything the projection needs; `Appointment` is read only for the visits. */
export async function loadIdentifiedSnapshot(): Promise<IdentifiedSnapshot> {
  const timeZone = await getUiTimeZone();
  const snapshotAt = new Date();
  const loaded = await prisma.$transaction(
    async (tx) => {
      const [patients, contacts, appointments, versions, enrichments, reviews] = await Promise.all([
        tx.patient.findMany({
          orderBy: { id: "asc" },
          select: { active: true, birthDate: true, gender: true, id: true, isDraft: true, mergedIntoPatientId: true, name: true },
        }),
        tx.contact.findMany({ orderBy: { id: "asc" }, select: { name: true, patientId: true } }),
        tx.appointment.findMany({
          orderBy: { id: "asc" },
          select: { end: true, id: true, patientId: true, start: true, status: true },
        }),
        tx.compositionVersion.findMany({
          // the latest version of each composition, in the two note templates only: enrichment compositions are not notes
          where: { followingVersions: { none: {} }, templateId: { in: [SOAP_TEMPLATE_ID, NARRATIVE_TEMPLATE_ID] } },
          orderBy: [{ encounteredAt: "asc" }, { id: "asc" }],
          select: {
            appointmentId: true,
            content: true,
            contentHash: true,
            encounteredAt: true,
            id: true,
            templateId: true,
            versionedComposition: { select: { ehr: { select: { patientId: true } } } },
          },
        }),
        tx.compositionVersion.findMany({
          where: { followingVersions: { none: {} }, templateId: ENRICHMENT_TEMPLATE_ID },
          orderBy: [{ encounteredAt: "asc" }, { id: "asc" }],
          select: { content: true, id: true, versionedComposition: { select: { ehr: { select: { patientId: true } } } } },
        }),
        tx.extractionReview.findMany({ select: { decidedAt: true, decision: true, observationId: true, revision: true } }),
      ]);
      return { appointments, contacts, enrichments, patients, reviews, versions };
    },
    { isolationLevel: "RepeatableRead", maxWait: 10_000, timeout: 30_000 },
  );
  return {
    appointments: loaded.appointments,
    contacts: loaded.contacts,
    enrichments: loaded.enrichments.map(({ content, id, versionedComposition }) => ({ content, id, sourcePatientId: versionedComposition.ehr.patientId })),
    notes: loaded.versions.map((version) => ({
      appointmentId: version.appointmentId,
      content: version.content,
      contentHash: version.contentHash,
      encounteredAt: version.encounteredAt,
      id: version.id,
      sourcePatientId: version.versionedComposition.ehr.patientId,
      templateId: version.templateId,
    })),
    patients: loaded.patients,
    reviews: loaded.reviews,
    snapshotAt,
    timeZone,
  };
}
