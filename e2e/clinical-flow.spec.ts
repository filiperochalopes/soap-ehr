import { expect, test } from "@playwright/test";

import { database, draftCount, loginAndLand, soapFields, state, storedDrafts, typeSoap, uniqueSoap } from "./support";

/**
 * The critical journey: sign in, pick the patient on the agenda, write the record, save. And the
 * guarantee behind it: whatever fails while saving, the text typed is still there afterwards.
 */
test("login → agenda → atender → registro → salvar: the note is stored and the draft goes away", async ({ page }) => {
  const { appointmentId, patientId, patientName } = state();
  const note = uniqueSoap("fluxo");

  await loginAndLand(page);
  await page.getByRole("button", { name: "Agenda" }).click();
  const agenda = page.getByRole("dialog", { name: "Agenda" }); // the home screen also has the search window open, listing the same patient
  await agenda.getByRole("option", { name: new RegExp(patientName) }).click();
  await agenda.getByRole("button", { name: "Atender" }).click();

  await expect(page).toHaveURL(new RegExp(`/patients/${patientId}/soap\\?.*appointmentId=${appointmentId}`));
  await expect(page.getByText(/vinculada/)).toBeVisible(); // the form knows it is the appointment's visit

  await typeSoap(page, note);
  const drafts = await storedDrafts(page);
  expect(drafts.join("")).not.toContain(note.subjective); // browser storage holds ciphertext only

  await page.getByRole("button", { name: "Salvar atendimento" }).click();

  await expect(soapFields(page).subjective).toHaveValue(""); // saved: the form came back clean on the record
  await expect.poll(() => draftCount(page)).toBe(0); // cleared only after the confirmed save

  const prisma = await database();
  const appointment = await prisma.appointment.findUnique({ where: { id: appointmentId } });
  expect(appointment?.status).toBe("fulfilled");
  const { getPatientClinicalCompositions } = await import("~/lib/ehr/compositions.server");
  const saved = (await getPatientClinicalCompositions(patientId)).filter((composition) => composition.subjective === note.subjective);
  expect(saved).toHaveLength(1);
  expect(saved[0].plan).toBe(note.plan);
  await expect(page.getByText(note.subjective).first()).toBeVisible(); // and it is in the history column
});

test("a network failure or a server error while saving keeps the text, and it saves once the service is back", async ({ page }) => {
  const { patientId } = state();
  const note = uniqueSoap("falha");
  const saveRequest = new RegExp(`/patients/${patientId}/soap`);

  await loginAndLand(page);
  await page.goto(`/patients/${patientId}/soap`);
  await typeSoap(page, note);
  await storedDrafts(page);

  for (const failure of ["network", "server"] as const) {
    await page.route(saveRequest, (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      return failure === "network" ? route.abort("failed") : route.fulfill({ body: "boom", status: 500 });
    });
    await page.getByRole("button", { name: "Salvar atendimento" }).click();

    await expect(page.getByRole("alert").filter({ hasText: /rascunho|continuam salvos/i })).toBeVisible(); // a toast, not the default error screen
    await expect(page).toHaveURL(saveRequest); // the route context is kept
    await page.unroute(saveRequest);

    await page.reload();
    await expect(soapFields(page).subjective).toHaveValue(note.subjective); // restored from the encrypted draft
    await expect(soapFields(page).plan).toHaveValue(note.plan);
  }

  await page.getByRole("button", { name: "Salvar atendimento" }).click();
  await expect.poll(() => draftCount(page)).toBe(0);

  const { getPatientClinicalCompositions } = await import("~/lib/ehr/compositions.server");
  await database();
  const saved = (await getPatientClinicalCompositions(patientId)).filter((composition) => composition.subjective === note.subjective);
  expect(saved).toHaveLength(1); // the failed attempts stored nothing, and the retry did not duplicate
});

test("a validation error from the server keeps the draft too", async ({ page }) => {
  const { patientId } = state();
  const note = uniqueSoap("validacao");

  await loginAndLand(page);
  await page.goto(`/patients/${patientId}/soap`);
  await typeSoap(page, note);
  await storedDrafts(page);
  // the browser blocks an empty required field, so the server is reached with a date it refuses
  await page.locator('input[name="encounteredAt"]').evaluate((input: HTMLInputElement) => input.removeAttribute("required"));
  await page.locator('input[name="encounteredAt"]').fill("");
  await page.getByRole("button", { name: "Salvar atendimento" }).click();

  await expect(page.getByRole("alert").filter({ hasText: /rascunho foi mantido/i })).toBeVisible();
  await expect(soapFields(page).subjective).toHaveValue(note.subjective);
  expect(await draftCount(page)).toBeGreaterThan(0);
});
