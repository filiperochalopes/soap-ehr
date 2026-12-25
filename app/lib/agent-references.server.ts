/**
 * POST /api/agent/references  body: {"data": "2026-12-28"}
 *
 * The patients of one day of the agenda as temporary codes, for a report written by an agent. It is called by the step
 * that prepares the request, with a `report` token, never by the agent. The answer has codes only: no name, time, order
 * or reason, so it may go into a prompt. `/api/agent/rehydrate` turns the codes back into names at delivery.
 */
import { z } from "zod";

import { dateString } from "~/lib/mcp/shared";
import { findCurrentPatient } from "~/lib/mcp/patient-lookup.server";
import { AGENT_REFERENCE_HOURS, newAgentReference } from "~/lib/privacy/agent-reference";
import { prisma } from "~/lib/prisma.server";
import { getDayRangeForTimeZone } from "~/lib/utils";

const NOT_HAPPENING = ["cancelled", "entered-in-error", "noshow"];
const NO_STORE = { "Cache-Control": "no-store" };

export type AgentReferenceDeps = {
  /** Counts only. */
  audit: (entry: { patients: number; tokenId: number; userId: number }) => Promise<void>;
  authenticate: (request: Request) => Promise<{ tokenId: number; user: { id: number } }>;
  now?: () => Date;
  timeZone: () => Promise<string>;
};

/** New codes on every call: two reports about the same patient cannot be linked by the code. */
async function createReferences(day: string, timeZone: string, now: Date) {
  const { end, start } = getDayRangeForTimeZone(day, timeZone);
  const appointments = await prisma.appointment.findMany({
    select: { patientId: true },
    where: { start: { gte: start, lte: end }, status: { notIn: NOT_HAPPENING } },
  });
  const found = await Promise.all([...new Set(appointments.map((item) => item.patientId))].map((id) => findCurrentPatient(id)));
  const patientIds = [...new Set(found.flatMap((patient) => (patient ? [patient.id] : [])))];
  const expiresAt = new Date(now.getTime() + AGENT_REFERENCE_HOURS * 3_600_000);
  const rows = patientIds.map((patientId) => ({ code: newAgentReference(), expiresAt, patientId }));
  await prisma.$transaction([
    prisma.agentReference.deleteMany({ where: { expiresAt: { lte: now } } }),
    prisma.agentReference.createMany({ data: rows }),
  ]);
  return { codes: rows.map((row) => row.code).sort(), expiresAt }; // sorted by code: the order of the day is not told
}

/** The patient behind a code, following merges; null when the code is unknown or expired. */
export async function findReferencedPatient(code: string, now = new Date()) {
  const reference = await prisma.agentReference.findUnique({ where: { code } });
  return reference && reference.expiresAt > now ? findCurrentPatient(reference.patientId) : null;
}

export async function handleAgentReferencesRequest(request: Request, deps: AgentReferenceDeps): Promise<Response> {
  if (request.method !== "POST") {
    return Response.json({ error: "method_not_allowed", message: "Use POST." }, { headers: { ...NO_STORE, Allow: "POST" }, status: 405 });
  }
  const auth = await deps.authenticate(request);
  const body = z.object({ data: dateString }).safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return Response.json({ error: "invalid_body", message: 'Send {"data": "YYYY-MM-DD"}.' }, { headers: NO_STORE, status: 400 });
  }
  const { codes, expiresAt } = await createReferences(body.data.data, await deps.timeZone(), (deps.now ?? (() => new Date()))());
  await deps.audit({ patients: codes.length, tokenId: auth.tokenId, userId: auth.user.id });
  return Response.json({ pacientes: codes, validade: expiresAt.toISOString() }, { headers: NO_STORE });
}
