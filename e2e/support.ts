import { readFileSync } from "node:fs";

import { expect, type Page } from "@playwright/test";

import { E2E_DATABASE_URL, E2E_PLUGIN_KEY, E2E_STATE_FILE, type E2eState } from "./env";

export const state = () => JSON.parse(readFileSync(E2E_STATE_FILE, "utf8")) as E2eState;

/** The app's own database client, pointed at the disposable database, for assertions on what was saved. */
export async function database() {
  Object.assign(process.env, { API_DRY_RUN: "false", DATABASE_URL: E2E_DATABASE_URL, PLUGIN_SECRET_ENCRYPTION_KEY: E2E_PLUGIN_KEY });
  return (await import("~/lib/prisma.server")).prisma;
}

/** Signs in through the login form, the way the doctor does. */
export async function login(page: Page, token = state().token) {
  await page.goto("/login");
  await page.locator('input[name="token"]').fill(token);
  await page.locator('button[type="submit"]').click();
}

export async function loginAndLand(page: Page) {
  await login(page);
  await expect(page).toHaveURL(/\/$/);
}

/** The four SOAP fields of the record form. */
export function soapFields(page: Page) {
  return {
    assessment: page.locator('textarea[name="assessment"]'),
    objective: page.locator('textarea[name="objective"]'),
    plan: page.locator('textarea[name="plan"]'),
    subjective: page.locator('textarea[name="subjective"]'),
  };
}

export async function typeSoap(page: Page, text: { assessment: string; objective: string; plan: string; subjective: string }) {
  const fields = soapFields(page);
  await fields.subjective.fill(text.subjective);
  await fields.objective.fill(text.objective);
  await fields.assessment.fill(text.assessment);
  await fields.plan.fill(text.plan);
}

/** Waits until the autosave wrote the draft (encrypted) to the browser, and returns the raw stored values. */
export async function storedDrafts(page: Page) {
  await expect
    .poll(() => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("encrypted-draft:")).length), {
      message: "the draft was never persisted",
    })
    .toBeGreaterThan(0);
  return page.evaluate(() =>
    Object.keys(localStorage)
      .filter((key) => key.startsWith("encrypted-draft:"))
      .map((key) => localStorage.getItem(key) ?? ""),
  );
}

export const draftCount = (page: Page) =>
  page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("encrypted-draft:")).length);

/** A unique SOAP text, so a spec finds exactly its own note among the ones other specs saved. */
export function uniqueSoap(label: string) {
  const mark = `${label}-${Date.now()}`;
  return {
    assessment: `Avaliação ${mark}`,
    objective: `Exame ${mark}`,
    plan: `Conduta ${mark}`,
    subjective: `Queixa ${mark}`,
  };
}
