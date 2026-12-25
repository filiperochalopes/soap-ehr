-- Additive only: one new table; no existing row or column is touched. A code is temporary (two days) and is the only
-- thing an agent knows a patient by. Losing the table only makes the current codes stop working.
--
-- Reverting (the views of omop/schema/mcp-read.sql read it, so they go first):
--   DROP SCHEMA IF EXISTS mcp CASCADE;
--   DROP TABLE "AgentReference";

-- CreateTable
CREATE TABLE "AgentReference" (
    "code" VARCHAR(16) NOT NULL,
    "patient_id" INTEGER NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgentReference_pkey" PRIMARY KEY ("code")
);

-- CreateIndex
CREATE INDEX "AgentReference_patient_id_idx" ON "AgentReference"("patient_id");

-- AddForeignKey
ALTER TABLE "AgentReference" ADD CONSTRAINT "AgentReference_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "Patient"("id") ON DELETE CASCADE ON UPDATE CASCADE;
