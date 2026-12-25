/**
 * The three commands of `pnpm omop:etl`, with their dependencies injected so the integration tests can run the real
 * code against a disposable database, a synthetic snapshot and a stand-in for the NER service.
 * Reports are counts and fixed labels only: never text, names, identifiers or SQL.
 */
import { randomUUID } from "node:crypto";

import type { Client } from "pg";

import type { NerItem, NerResult } from "../../app/lib/privacy/ner-client.server";
import { PRIVACY_POLICY_VERSION } from "../../app/lib/privacy/protect";
import {
  assertPublishable,
  buildPublishable,
  planSnapshot,
  protectPlannedNotes,
  type Plan,
  type ProtectionResult,
} from "./build";
import { EtlFailure, failureLabel } from "./failure";
import {
  acquireLock,
  databaseDigest,
  expectedCounts,
  failRun,
  lastPublished,
  loadShifts,
  publish,
  readReusable,
  releaseLock,
  startRun,
  targetCounts,
} from "./publish";
import type { IdentifiedSnapshot } from "./snapshot";

export type EtlDeps = {
  client: Client;
  detect: (items: readonly NerItem[]) => Promise<NerResult>;
  loadSnapshot: () => Promise<IdentifiedSnapshot>;
  nerConfigured: () => boolean;
};

function workOf(plan: Plan) {
  const pending = plan.notes.filter((note) => note.pending);
  return {
    notesReused: plan.notes.length - pending.length,
    notesToProtect: pending.length,
    sectionsToSend: pending.reduce((sum, note) => sum + (note.pending?.length ?? 0), 0),
  };
}

function sourceOf(plan: Plan) {
  return { aliases: plan.aliases.length, measurements: plan.measurements.length, notes: plan.notes.length, persons: plan.persons.length, visits: plan.visits.length };
}

/** Pending compositions that ALL failed: the service was unusable, so nothing new is promoted. */
function everythingPendingBlocked(plan: Plan, protection: ProtectionResult) {
  const pending = plan.notes.filter((note) => note.pending).length;
  const blocked = Object.values(protection.blocked).reduce((sum, count) => sum + count, 0);
  return pending > 0 && blocked === pending;
}

export async function planCommand(deps: EtlDeps, options: { dryRun: boolean }) {
  const snapshot = await deps.loadSnapshot();
  const plan = planSnapshot(snapshot, await readReusable(deps.client));
  const report: Record<string, unknown> = {
    excluded: plan.excluded,
    policyVersion: PRIVACY_POLICY_VERSION,
    prerequisites: { nerConfigured: deps.nerConfigured() },
    source: sourceOf(plan),
    target: await targetCounts(deps.client),
    work: workOf(plan),
  };
  if (!options.dryRun) {
    return report;
  }
  // full rehearsal in memory: the real service is called, nothing is written (shifts are drawn but not stored)
  const shifts = await loadShifts(deps.client, plan.persons.map((person) => person.id), false);
  const protection = await protectPlannedNotes(plan, deps.detect);
  const out = buildPublishable(plan, protection, shifts, snapshot.snapshotAt);
  assertPublishable(out, plan);
  report.rehearsal = {
    coverage: out.coverage,
    nerRevision: protection.nerRevision,
    wouldPromote: !everythingPendingBlocked(plan, protection),
    wouldWrite: expectedCounts(out),
  };
  return report;
}

export async function runCommand(deps: EtlDeps) {
  const { client } = deps;
  await acquireLock(client);
  const runId = randomUUID();
  try {
    const snapshot = await deps.loadSnapshot();
    await startRun(client, runId, snapshot.snapshotAt);
    try {
      const plan = planSnapshot(snapshot, await readReusable(client));
      const shifts = await loadShifts(client, plan.persons.map((person) => person.id), true);
      const protection = await protectPlannedNotes(plan, deps.detect); // no database transaction is open during inference
      if (everythingPendingBlocked(plan, protection)) {
        throw new EtlFailure("privacy_incomplete"); // the previous generation, if any, stays as it was
      }
      const out = buildPublishable(plan, protection, shifts, snapshot.snapshotAt);
      assertPublishable(out, plan);
      const statistics = await publish(client, out, runId);
      return { runId, ...statistics };
    } catch (error) {
      await failRun(client, runId, failureLabel(error)).catch(() => undefined);
      throw error;
    }
  } finally {
    await releaseLock(client).catch(() => undefined);
  }
}

/** Checks the published snapshot against itself and reports, separately, how far the source has moved since. */
export async function verifyCommand(deps: EtlDeps) {
  const published = await lastPublished(deps.client);
  if (!published) {
    throw new EtlFailure("no_published_generation");
  }
  const recorded = published.statistics?.targetDigest;
  if ((await databaseDigest(deps.client)) !== recorded) {
    throw new EtlFailure("verification_failed"); // the snapshot no longer is what was published
  }
  const reusable = await readReusable(deps.client);
  const plan = planSnapshot(await deps.loadSnapshot(), reusable);
  const live = new Set(plan.notes.map((note) => note.sourceId));
  const work = workOf(plan);
  return {
    generation: { completedAt: published.completed_at.toISOString(), policyVersion: published.policy_version },
    result: "verified",
    sourceSince: {
      fresh: work.notesToProtect === 0 && [...reusable.keys()].every((id) => live.has(id)) && published.policy_version === PRIVACY_POLICY_VERSION,
      notesRemoved: [...reusable.keys()].filter((id) => !live.has(id)).length,
      notesToRefresh: work.notesToProtect,
      policyOutdated: published.policy_version !== PRIVACY_POLICY_VERSION,
    },
    target: await targetCounts(deps.client),
  };
}
