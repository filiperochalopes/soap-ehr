import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";

/**
 * A stored Docs credential that can no longer be decrypted (the encryption key was rotated, or the
 * value is damaged) must not break the pages that read it: the patient record and the settings
 * page load, the integration shows as not configured, and the physician can register the key
 * again. Runs only with INTEGRATION_DATABASE_URL (localhost only), with a throwaway user.
 */
const url = process.env.INTEGRATION_DATABASE_URL;
const skip = url ? false : "INTEGRATION_DATABASE_URL is not set";

if (url) {
  assert.match(new URL(url).hostname, /^(localhost|127\.0\.0\.1)$/, "integration tests only run against localhost");
  process.env.DATABASE_URL = url;
  process.env.API_DRY_RUN = "false";
  process.env.PLUGIN_SECRET_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  process.env.DOCS_APP_BASE_URL = "http://docs.invalid";
}

test("an unreadable Docs credential reads as not configured, and can be registered again", { skip }, async () => {
  const { prisma } = await import("~/lib/prisma.server");
  const { getDocsIntegrationSettings, setDocsIntegrationSettings } = await import("~/lib/plugins/docs/integration.server");
  const { getPluginCredential, PluginCredentialUnreadableError } = await import("~/lib/plugin-credentials.server");

  const user = await prisma.authUser.create({ data: { crm: `V${process.pid}`, crmUf: "NA", fullName: `Dr zunread${process.pid}` } });
  const originalError = console.error;
  const logged: unknown[][] = [];

  try {
    await setDocsIntegrationSettings({ apiKey: "docs-key-one", medicalCertificateTemplateId: "tpl-1", userId: user.id });
    assert.equal((await getDocsIntegrationSettings(user.id)).configured, true);

    // same shape, but the authentication tag no longer matches: what a rotated key looks like
    const stored = await prisma.userPluginCredential.findUniqueOrThrow({ where: { userId_pluginId: { pluginId: "docs", userId: user.id } } });
    const [version, iv, , ciphertext] = stored.encryptedSecret.split(":");
    await prisma.userPluginCredential.update({
      data: { encryptedSecret: [version, iv, randomBytes(16).toString("base64url"), ciphertext].join(":") },
      where: { id: stored.id },
    });

    // the credentials module says so with its own error, which any plugin can recognise (MeuExame shows its message)
    await assert.rejects(getPluginCredential(user.id, "docs"), (error) => error instanceof PluginCredentialUnreadableError && /Configurações/.test(error.message));

    console.error = (...args: unknown[]) => void logged.push(args);
    const settings = await getDocsIntegrationSettings(user.id);
    console.error = originalError;

    assert.equal(settings.configured, false, "reads as not configured instead of throwing");
    assert.equal(settings.medicalCertificateTemplateId, "");
    assert.equal(logged.length, 1, "the failure is logged once");
    assert.ok(!JSON.stringify(logged).includes("docs-key-one"), "the log never carries the secret");

    // registering the key again replaces the unreadable value
    await setDocsIntegrationSettings({ apiKey: "docs-key-two", medicalCertificateTemplateId: "", userId: user.id });
    assert.equal((await getDocsIntegrationSettings(user.id)).configured, true);
  } finally {
    console.error = originalError;
    await prisma.authUser.delete({ where: { id: user.id } });
    await prisma.$disconnect();
  }
});
