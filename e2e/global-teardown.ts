import { readFileSync, rmSync } from "node:fs";

import { E2E_DATABASE_URL, E2E_PLUGIN_KEY, E2E_STATE_FILE, assertDisposableDatabase, type E2eState } from "./env";

/** Deletes exactly the rows the setup and the specs created, then the state file (it holds a token). */
export default async function globalTeardown() {
  assertDisposableDatabase(E2E_DATABASE_URL);
  let state: E2eState;
  try {
    state = JSON.parse(readFileSync(E2E_STATE_FILE, "utf8")) as E2eState;
  } catch {
    return; // the setup never got to write it
  }
  Object.assign(process.env, { API_DRY_RUN: "false", DATABASE_URL: E2E_DATABASE_URL, PLUGIN_SECRET_ENCRYPTION_KEY: E2E_PLUGIN_KEY });

  const { prisma } = await import("~/lib/prisma.server");
  const patients = { in: [state.patientId] };
  try {
    await prisma.clinicalDocumentWebhookEvent.deleteMany({ where: { authorUserId: state.userId } });
    await prisma.clinicalAttachment.deleteMany({ where: { patientId: patients } });
    await prisma.encounterDraft.deleteMany({ where: { patientId: patients } });
    await prisma.appointment.deleteMany({ where: { patientId: patients } });
    await prisma.auditLog.deleteMany({ where: { userId: state.userId } });
    await prisma.compositionVersion.deleteMany({ where: { composerUserId: state.userId } });
    await prisma.versionedComposition.deleteMany({ where: { ehr: { patientId: patients } } });
    await prisma.contribution.deleteMany({ where: { committerUserId: state.userId } });
    await prisma.ehrRecord.deleteMany({ where: { patientId: patients } });
    await prisma.patient.deleteMany({ where: { id: patients } });
    await prisma.authToken.deleteMany({ where: { userId: state.userId } });
    await prisma.authUser.deleteMany({ where: { id: state.userId } });
  } finally {
    await prisma.$disconnect();
    rmSync(E2E_STATE_FILE, { force: true });
  }
}
