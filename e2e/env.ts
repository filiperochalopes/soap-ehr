/** Constants shared by the Playwright config, the seed and the specs. Synthetic and local only. */
export const E2E_PORT = 5198;
export const E2E_ORIGIN = `http://127.0.0.1:${E2E_PORT}`;
export const E2E_DOCS_ORIGIN = "http://docs.e2e.test";
export const E2E_DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? "postgresql://clinic:clinic_test@127.0.0.1:55440/soap_ehr_test";

/** Throwaway key of this suite's plugin credentials: exactly 32 bytes, base64. */
export const E2E_PLUGIN_KEY = Buffer.from("e2e-throwaway-plugin-key-pad32!!").toString("base64");

/** The Docs API key the seeded user "registered": signs the webhooks the fake Docs service sends. */
export const E2E_DOCS_API_KEY = "docs-e2e-api-key-not-a-secret";

export const E2E_STATE_FILE = new URL("./.state.json", import.meta.url).pathname;

export type E2eState = {
  appointmentId: number;
  patientId: number;
  patientName: string;
  token: string;
  userId: number;
};

/** Refuses anything but a local disposable database: the suite creates and deletes rows. */
export function assertDisposableDatabase(url: string) {
  const parsed = new URL(url);
  if (!/^(127\.0\.0\.1|localhost)$/.test(parsed.hostname) || !parsed.pathname.endsWith("_test")) {
    throw new Error(`E2E refuses to run against ${parsed.hostname}${parsed.pathname}: only a local *_test database is allowed.`);
  }
}
