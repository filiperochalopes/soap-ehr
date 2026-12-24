-- EnrichmentMark: which rules a note version was last processed with, including "nothing found" and failures.
--
-- Additive only: one new table and one index; no existing row or column is touched. The mark is technical (no clinical
-- data, no text): dropping it only makes the notes be processed again, with the same result.
--
-- The index serves the decision lookup, which follows an observation id across the versions of its enrichment.
--
-- Reverting:
--   DROP TABLE "EnrichmentMark";
--   DROP INDEX "ExtractionReview_observation_id_idx";

-- CreateTable
CREATE TABLE "EnrichmentMark" (
    "source_version_id" CHAR(36) NOT NULL,
    "rules_version" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "failure_code" TEXT,
    "processed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EnrichmentMark_pkey" PRIMARY KEY ("source_version_id")
);

-- CreateIndex
CREATE INDEX "ExtractionReview_observation_id_idx" ON "ExtractionReview"("observation_id");

-- AddForeignKey
ALTER TABLE "EnrichmentMark" ADD CONSTRAINT "EnrichmentMark_source_version_id_fkey" FOREIGN KEY ("source_version_id") REFERENCES "CompositionVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A failure has a code and nothing else does.
ALTER TABLE "EnrichmentMark" ADD CONSTRAINT "EnrichmentMark_outcome_check"
  CHECK ("outcome" IN ('extracted', 'empty', 'failed') AND ("outcome" = 'failed') = ("failure_code" IS NOT NULL));
