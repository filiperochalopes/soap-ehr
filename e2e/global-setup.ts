import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import {
  E2E_DATABASE_URL,
  E2E_DOCS_API_KEY,
  E2E_DOCS_ORIGIN,
  E2E_PLUGIN_KEY,
  E2E_STATE_FILE,
  assertDisposableDatabase,
  type E2eState,
} from "./env";

/**
 * Seeds the synthetic world of the suite in the disposable database: a doctor with a full token and
 * a registered Docs credential, and one patient with a booked appointment today (Brasília). The ids
 * go to a state file so the teardown removes exactly these rows.
 */
export default async function globalSetup() {
  assertDisposableDatabase(E2E_DATABASE_URL);
  Object.assign(process.env, {
    API_DRY_RUN: "false",
    DATABASE_URL: E2E_DATABASE_URL,
    DOCS_APP_BASE_URL: E2E_DOCS_ORIGIN,
    PLUGIN_SECRET_ENCRYPTION_KEY: E2E_PLUGIN_KEY,
  });

  const { prisma } = await import("~/lib/prisma.server");
  const { addTokenToUser } = await import("~/lib/auth.server");
  const { setDocsIntegrationSettings } = await import("~/lib/plugins/docs/integration.server");

  const tag = `e2e${Date.now()}`;
  const user = await prisma.authUser.create({ data: { crm: tag.slice(-8), crmUf: "NA", fullName: `Dra. ${tag}` } });
  await setDocsIntegrationSettings({ apiKey: E2E_DOCS_API_KEY, medicalCertificateTemplateId: "", userId: user.id });
  const { rawToken } = await addTokenToUser(user.id, "full");

  const patientName = `Paciente ${tag}`;
  const patient = await prisma.patient.create({
    data: { birthDate: new Date("1984-08-14"), gender: "female", name: patientName },
  });
  const day = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10); // today in Brasília
  const start = new Date(`${day}T15:00:00Z`);
  const appointment = await prisma.appointment.create({
    data: { appointmentType: "routine", end: new Date(start.getTime() + 30 * 60_000), patientId: patient.id, start, status: "booked" },
  });
  await prisma.$disconnect();

  const state: E2eState = { appointmentId: appointment.id, patientId: patient.id, patientName, token: rawToken, userId: user.id };
  mkdirSync(dirname(E2E_STATE_FILE), { recursive: true });
  writeFileSync(E2E_STATE_FILE, JSON.stringify(state), { mode: 0o600 });
}
