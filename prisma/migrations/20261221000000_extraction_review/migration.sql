-- ExtractionReview: the human decisions (verify / reject) on values extracted from a note.
--
-- Additive only: one new table, no existing row or column is touched, and nothing writes to it until the enrichment
-- step ships. It holds events, never a value, a text span or a copy of the observation: the extracted content lives
-- in the openEHR enrichment composition. An observation's state is its latest event; no event means "unverified".
--
-- Append-only is enforced here and not only in the application: a decision is corrected by a new event.
--
-- Reverting (nothing may reference the table yet):
--   DROP TABLE "ExtractionReview";
--   DROP FUNCTION extraction_review_append_only();

-- CreateTable
CREATE TABLE "ExtractionReview" (
    "id" CHAR(36) NOT NULL,
    "composition_version_id" CHAR(36) NOT NULL,
    "observation_id" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "decision" TEXT NOT NULL,
    "reviewer_user_id" INTEGER NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "decided_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExtractionReview_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ExtractionReview_composition_version_id_idx" ON "ExtractionReview"("composition_version_id");

-- CreateIndex
CREATE UNIQUE INDEX "ExtractionReview_composition_version_id_observation_id_revi_key" ON "ExtractionReview"("composition_version_id", "observation_id", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "ExtractionReview_reviewer_user_id_idempotency_key_key" ON "ExtractionReview"("reviewer_user_id", "idempotency_key");

-- AddForeignKey
ALTER TABLE "ExtractionReview" ADD CONSTRAINT "ExtractionReview_composition_version_id_fkey" FOREIGN KEY ("composition_version_id") REFERENCES "CompositionVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExtractionReview" ADD CONSTRAINT "ExtractionReview_reviewer_user_id_fkey" FOREIGN KEY ("reviewer_user_id") REFERENCES "AuthUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A decision is verify or reject; the first event of a target is revision 1.
ALTER TABLE "ExtractionReview" ADD CONSTRAINT "ExtractionReview_decision_check"
  CHECK ("decision" IN ('verified', 'rejected'));

ALTER TABLE "ExtractionReview" ADD CONSTRAINT "ExtractionReview_revision_check"
  CHECK ("revision" >= 1);

-- Events are never rewritten or removed.
CREATE FUNCTION extraction_review_append_only() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ExtractionReview is append-only';
END;
$$;

CREATE TRIGGER "ExtractionReview_append_only"
  BEFORE UPDATE OR DELETE ON "ExtractionReview"
  FOR EACH ROW EXECUTE FUNCTION extraction_review_append_only();
