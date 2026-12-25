import { expect, test } from "@playwright/test";

import { E2E_ORIGIN } from "./env";
import { login, loginAndLand, state } from "./support";

test("without a session every clinical route goes to the login", async ({ page }) => {
  const { patientId } = state();
  for (const path of ["/", `/patients/${patientId}/soap`]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login$/);
  }
});

test("a token the server does not know is refused with a message, and no session starts", async ({ context, page }) => {
  await login(page, "token-que-nao-existe");

  await expect(page.getByText("Token não reconhecido ou inativo.")).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
  expect(await context.cookies(E2E_ORIGIN)).toEqual([]);
});

test("the session cookie is httpOnly and the token never reaches browser storage; logout ends the session", async ({ context, page }) => {
  const { token } = state();
  await loginAndLand(page);

  const cookie = (await context.cookies(E2E_ORIGIN)).find((item) => item.name === "clinic_token");
  expect(cookie?.httpOnly).toBe(true);
  expect(cookie?.sameSite).toBe("Lax");

  const visible = await page.evaluate(() => ({
    cookie: document.cookie,
    local: JSON.stringify({ ...localStorage }),
    session: JSON.stringify({ ...sessionStorage }),
  }));
  for (const where of Object.values(visible)) {
    expect(where).not.toContain(token); // AGENTS.md: the login token is not a draft key and not script-readable
  }

  await page.getByRole("button", { name: "Menu do usuário" }).click();
  await page.getByRole("menuitem", { name: "Sair" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
});
