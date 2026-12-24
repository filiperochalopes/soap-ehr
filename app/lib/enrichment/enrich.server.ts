/**
 * Writes the enrichment of SOAP notes: reads the Objective of a saved version and stores its measurements in a linked
 * openEHR composition. The note itself, its appointment and its author are never touched.
 *
 * It runs after the note is committed, never inside that transaction, and depends on nothing but the database. The
 * enrichment of one note is one versioned composition, whose id is derived from the note's, so there is a single line
 * of versions per note whatever process gets there first.
 */
import { randomUUID } from "node:crypto";

import type { Prisma, PrismaClient } from "@prisma/client";

import { writeAuditLog } from "~/lib/audit.server";
import { contentHash } from "~/lib/ehr/compositions.server";
import { ensureEnrichmentKnowledge } from "~/lib/ehr/knowledge.server";
import { compositionNarrativeSections, compositionSchema } from "~/lib/ehr/rm";
import {
  buildEnrichmentComposition,
  ENRICHMENT_ARCHETYPE_ID,
  ENRICHMENT_OPERATIONAL_TEMPLATE,
  ENRICHMENT_TEMPLATE_ID,
  readEnrichmentComposition,
  type Measurement,
} from "~/lib/ehr/templates/enrichment.server";
import { SOAP_NODE_IDS, SOAP_TEMPLATE_ID } from "~/lib/ehr/templates/soap";
import { patientAndMergedIds } from "~/lib/mcp/patient-lookup.server";
import { prisma } from "~/lib/prisma.server";
import { ENRICHMENT_RULES, planEnrichment, stableUuid, type EnrichmentPlan } from "./plan.server";

type EnrichmentClient = PrismaClient | Prisma.TransactionClient;

const MAX_ATTEMPTS = 3;
const PAGE_SIZE = 50;

/** `skipped`: not a current SOAP note, or already processed with these rules. */
export type EnrichmentOutcome = "empty" | "extracted" | "failed" | "skipped" | "unchanged";
export type EnrichmentResult = { outcome: EnrichmentOutcome; plan?: EnrichmentPlan };

export function enrichmentCompositionId(noteVersionedCompositionId: string) {
  return stableUuid("enrichment", noteVersionedCompositionId);
}

/** Serializes everything that writes about one enrichment: its versions and the decisions on them. */
export async function lockEnrichment(tx: Prisma.TransactionClient, versionedCompositionId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${versionedCompositionId}, 0))`;
}

/** The author of an enrichment. Inactive, so it can neither sign in nor hold a working token, and nobody mistakes it for a clinician. */
async function ensureExtractorUser(tx: Prisma.TransactionClient) {
  const identity = { fullName: "Extração automática", isActive: false };
  return tx.authUser.upsert({
    where: { crm_crmUf: { crm: "EXTRACTOR", crmUf: "NA" } },
    create: { crm: "EXTRACTOR", crmUf: "NA", ...identity },
    update: identity,
  });
}

function countByKind(kinds: readonly string[]) {
  const counts: Record<string, number> = {};
  for (const kind of kinds) {
    counts[kind] = (counts[kind] ?? 0) + 1;
  }
  return counts;
}

async function writeVersion(
  tx: Prisma.TransactionClient,
  input: {
    ehrId: string;
    encounteredAt: Date;
    plan: EnrichmentPlan;
    previous: { id: string; versionNumber: number } | null;
    versionedCompositionId: string;
  },
) {
  await ensureEnrichmentKnowledge(tx);
  const author = await ensureExtractorUser(tx);
  const content = buildEnrichmentComposition({
    composer: { id: author.id, name: author.fullName },
    encounteredAt: input.encounteredAt,
    measurements: input.plan.measurements,
  });
  const contribution = await tx.contribution.create({
    data: {
      changeType: input.previous ? "modification" : "creation",
      committerUserId: author.id,
      description: "Derive measurements from a clinical note",
      ehrId: input.ehrId,
    },
  });
  if (!input.previous) {
    await tx.versionedComposition.create({ data: { ehrId: input.ehrId, id: input.versionedCompositionId } });
  }
  const versionId = randomUUID();
  await tx.compositionVersion.create({
    data: {
      // no appointment: the enrichment is not an encounter and must not close, hold or count for one
      archetypeId: ENRICHMENT_ARCHETYPE_ID,
      composerUserId: author.id,
      content: content as Prisma.InputJsonValue,
      contentHash: contentHash(content),
      contributionId: contribution.id,
      encounteredAt: input.encounteredAt,
      fhirCompositionId: `enrichment-${versionId}`,
      id: versionId,
      precedingVersionId: input.previous?.id ?? null,
      templateId: ENRICHMENT_TEMPLATE_ID,
      title: ENRICHMENT_OPERATIONAL_TEMPLATE.name,
      versionedCompositionId: input.versionedCompositionId,
      versionNumber: (input.previous?.versionNumber ?? 0) + 1,
    },
  });
  await writeAuditLog(tx, {
    action: input.previous ? "enrichment.updated" : "enrichment.created",
    category: "ehr",
    entityId: versionId,
    entityType: "CompositionVersion",
    metadata: {
      created: countByKind(input.plan.created),
      kept: countByKind(input.plan.kept),
      replaced: countByKind(input.plan.replaced),
      rules: ENRICHMENT_RULES,
    },
    userId: author.id,
  });
}

async function processVersion(db: EnrichmentClient, noteVersionId: string, tx: Prisma.TransactionClient | null): Promise<EnrichmentResult> {
  const note = await db.compositionVersion.findFirst({
    select: { versionedCompositionId: true },
    where: { id: noteVersionId, templateId: SOAP_TEMPLATE_ID },
  });
  if (!note) {
    return { outcome: "skipped" };
  }
  const versionedCompositionId = enrichmentCompositionId(note.versionedCompositionId);
  if (tx) {
    await lockEnrichment(tx, versionedCompositionId);
  }

  // read after the lock: whoever held it may have just processed this note
  const [source, previous] = await Promise.all([
    db.compositionVersion.findFirst({
      select: {
        content: true,
        contentHash: true,
        encounteredAt: true,
        enrichmentMark: true,
        id: true,
        versionedComposition: { select: { ehrId: true } },
      },
      where: { followingVersions: { none: {} }, id: noteVersionId },
    }),
    db.compositionVersion.findFirst({
      select: { content: true, id: true, versionNumber: true },
      where: { followingVersions: { none: {} }, versionedCompositionId },
    }),
  ]);
  const mark = source?.enrichmentMark;
  if (!source || (mark && mark.rulesVersion === ENRICHMENT_RULES && mark.outcome !== "failed")) {
    return { outcome: "skipped" };
  }

  const objective = compositionNarrativeSections(compositionSchema.parse(source.content)).find(
    (section) => section.nodeId === SOAP_NODE_IDS.objective,
  );
  const stored: Measurement[] = previous ? readEnrichmentComposition(previous.content) : [];
  const plan = planEnrichment(
    {
      contentHash: source.contentHash,
      encounteredAt: source.encounteredAt,
      id: source.id,
      nodeId: SOAP_NODE_IDS.objective,
      text: objective?.text ?? "",
    },
    stored,
    new Date(),
  );
  const changed = plan.created.length + plan.replaced.length > 0;
  const outcome = changed || !previous ? (plan.measurements.length ? "extracted" : "empty") : "unchanged";

  if (tx) {
    if (changed) {
      await writeVersion(tx, {
        ehrId: source.versionedComposition.ehrId,
        encounteredAt: source.encounteredAt,
        plan,
        previous,
        versionedCompositionId,
      });
    }
    const processed = {
      attempts: 1,
      failureCode: null,
      outcome: plan.measurements.length ? "extracted" : "empty",
      processedAt: new Date(),
      rulesVersion: ENRICHMENT_RULES,
    };
    await tx.enrichmentMark.upsert({
      create: { sourceVersionId: source.id, ...processed },
      update: processed,
      where: { sourceVersionId: source.id },
    });
  }
  return { outcome, plan };
}

/** Counts the failure without ever keeping its message, which could carry a piece of the note. */
async function markFailure(noteVersionId: string, error: unknown) {
  const isDatabase = error instanceof Error && typeof (error as { code?: unknown }).code === "string";
  const failed = { failureCode: isDatabase ? "database_error" : "content_invalid", outcome: "failed", processedAt: new Date() };
  const current = await prisma.enrichmentMark.findUnique({ where: { sourceVersionId: noteVersionId } });
  const attempts = current?.rulesVersion === ENRICHMENT_RULES && current.outcome === "failed" ? current.attempts + 1 : 1;
  await prisma.enrichmentMark.upsert({
    create: { ...failed, attempts, rulesVersion: ENRICHMENT_RULES, sourceVersionId: noteVersionId },
    update: { ...failed, attempts, rulesVersion: ENRICHMENT_RULES },
    where: { sourceVersionId: noteVersionId },
  });
}

/** Processes one note version. Never throws: a failure is marked, counted and leaves what existed as it was. */
export async function enrichNote(noteVersionId: string, options: { apply: boolean }): Promise<EnrichmentResult> {
  try {
    return options.apply
      ? await prisma.$transaction((tx) => processVersion(tx, noteVersionId, tx))
      : await processVersion(prisma, noteVersionId, null);
  } catch (error) {
    if (options.apply) {
      await markFailure(noteVersionId, error).catch(() => undefined);
    }
    return { outcome: "failed" };
  }
}

/** Notes of a patient that the current rules have not read yet, or could not read. */
export async function countUnreadNotes(patientId: number) {
  const current = {
    followingVersions: { none: {} },
    templateId: SOAP_TEMPLATE_ID,
    versionedComposition: { ehr: { patientId: { in: await patientAndMergedIds(patientId) } } },
  };
  const [pending, failed] = await Promise.all([
    prisma.compositionVersion.count({
      where: { ...current, OR: [{ enrichmentMark: null }, { enrichmentMark: { rulesVersion: { not: ENRICHMENT_RULES } } }] },
    }),
    prisma.compositionVersion.count({ where: { ...current, enrichmentMark: { outcome: "failed", rulesVersion: ENRICHMENT_RULES } } }),
  ]);
  return { failed, pending };
}

/** Current SOAP notes never processed with these rules, or that failed fewer times than the limit. */
function pendingNotes(after: string | undefined, take: number, patientId: number | undefined) {
  return prisma.compositionVersion.findMany({
    orderBy: { id: "asc" },
    select: { id: true },
    take,
    where: {
      OR: [
        { enrichmentMark: null },
        { enrichmentMark: { rulesVersion: { not: ENRICHMENT_RULES } } },
        { enrichmentMark: { attempts: { lt: MAX_ATTEMPTS }, outcome: "failed" } },
      ],
      followingVersions: { none: {} },
      id: after ? { gt: after } : undefined,
      templateId: SOAP_TEMPLATE_ID,
      versionedComposition: patientId === undefined ? undefined : { ehr: { patientId } },
    },
  });
}

export type BackfillReport = {
  measurements: Record<string, { conflicts: number; created: number; kept: number; replaced: number }>;
  mode: "apply" | "dry-run";
  notes: Record<EnrichmentOutcome, number>;
  rules: string;
  skipped: Record<string, { ambiguous: number; context: number; implausible: number }>;
};

/**
 * Processes every pending note, one transaction each, in pages. What is done is marked, so an interrupted run is
 * resumed by running it again. The report has only counts. `patientId` restricts it to the notes of one record.
 */
export async function runBackfill(options: { apply: boolean; limit?: number; patientId?: number }): Promise<BackfillReport> {
  const report: BackfillReport = {
    measurements: {},
    mode: options.apply ? "apply" : "dry-run",
    notes: { empty: 0, extracted: 0, failed: 0, skipped: 0, unchanged: 0 },
    rules: ENRICHMENT_RULES,
    skipped: {},
  };
  let remaining = options.limit ?? Number.POSITIVE_INFINITY;
  let after: string | undefined;
  while (remaining > 0) {
    const page = await pendingNotes(after, Math.min(PAGE_SIZE, remaining), options.patientId);
    if (page.length === 0) {
      break;
    }
    for (const { id } of page) {
      const { outcome, plan } = await enrichNote(id, options);
      report.notes[outcome] += 1;
      for (const change of ["conflicts", "created", "kept", "replaced"] as const) {
        for (const kind of plan?.[change] ?? []) {
          report.measurements[kind] ??= { conflicts: 0, created: 0, kept: 0, replaced: 0 };
          report.measurements[kind][change] += 1;
        }
      }
      for (const { kind, reason } of plan?.skipped ?? []) {
        report.skipped[kind] ??= { ambiguous: 0, context: 0, implausible: 0 };
        report.skipped[kind][reason] += 1;
      }
    }
    after = page.at(-1)!.id;
    remaining -= page.length;
  }
  return report;
}
