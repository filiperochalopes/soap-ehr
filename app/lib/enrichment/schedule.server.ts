/** Starts the enrichment of a note that has just been committed. */
import { env } from "~/lib/env.server";
import { enrichNote } from "./enrich.server";

/**
 * Fire and forget: the caller neither waits nor learns the result, so it can never delay or fail the save. A note lost
 * to a restart has no mark, and the next backfill picks it up.
 */
export function scheduleEnrichment(noteVersionId: string) {
  if (!env.ENRICHMENT_ENABLED) {
    return;
  }
  setImmediate(() => {
    void enrichNote(noteVersionId, { apply: true }).then(({ outcome }) => {
      if (outcome === "failed") {
        console.error("[enrichment] failed"); // the code is in the mark; the message could carry note text
      }
    });
  });
}
