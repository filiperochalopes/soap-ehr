/**
 * Backfill of measurements from the SOAP notes already saved.
 *
 *   pnpm enrich:backfill                      rehearsal: reads everything pending, writes nothing (the default)
 *   pnpm enrich:backfill --apply [--limit N]  writes, one transaction per note; run again to resume
 *
 * Prints counts only. Exits 1 when any note failed.
 */
import { runBackfill } from "../app/lib/enrichment/enrich.server";
import { prisma } from "../app/lib/prisma.server";
import { parseBackfillArgs } from "./enrich-backfill-args";

const USAGE = "Usage: pnpm enrich:backfill [--dry-run | --apply] [--limit <n>]";

async function main() {
  const options = parseBackfillArgs(process.argv.slice(2));
  if (!options) {
    console.error(USAGE);
    process.exitCode = 1;
    return;
  }
  const report = await runBackfill(options);
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.notes.failed > 0 ? 1 : 0;
}

main()
  .catch(() => {
    console.error("enrich:backfill failed: database_error"); // a driver message can carry query parameters
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
