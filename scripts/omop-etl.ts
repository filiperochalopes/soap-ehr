import { Client } from "pg";

import { prisma } from "../app/lib/prisma.server";
import { createNerClientFromEnvironment, nerServiceUrl } from "../app/lib/privacy/ner-client.server";
import { parseArgs } from "./omop/args";
import { planCommand, runCommand, verifyCommand, type EtlDeps } from "./omop/etl";
import { EtlFailure, failureLabel } from "./omop/failure";
import { loadIdentifiedSnapshot } from "./omop/snapshot";

function requiredUrl(name: "DATABASE_URL" | "OMOP_DATABASE_URL") {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new EtlFailure("configuration");
  }
  return value;
}

function nerConfigured() {
  try {
    nerServiceUrl();
    return true;
  } catch {
    return false;
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  requiredUrl("DATABASE_URL");
  const client = new Client({ connectionString: requiredUrl("OMOP_DATABASE_URL") });
  await client.connect();
  try {
    const deps: EtlDeps = {
      client,
      detect: (items) => createNerClientFromEnvironment().detect(items),
      loadSnapshot: loadIdentifiedSnapshot,
      nerConfigured,
    };
    const report =
      args.command === "plan"
        ? await planCommand(deps, { dryRun: args.dryRun })
        : args.command === "run"
          ? await runCommand(deps)
          : await verifyCommand(deps);
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await client.end();
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  const label = failureLabel(error);
  console.error(label === "usage" ? "Usage: pnpm omop:etl <plan [--dry-run]|run|verify>" : `omop:etl failed: ${label}`);
  process.exitCode = 1;
});
