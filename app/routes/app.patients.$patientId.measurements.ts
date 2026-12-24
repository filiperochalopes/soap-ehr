import { requireUserSession } from "~/lib/auth.server";
import { countUnreadNotes } from "~/lib/enrichment/enrich.server";
import { getPatientMeasurements, type CurrentMeasurement } from "~/lib/enrichment/measurements.server";
import { parseReviewRequest, ReviewFailure, type ReviewFailureCode } from "~/lib/enrichment/review";
import { recordExtractionReview } from "~/lib/enrichment/review.server";
import type { MeasurementsResponse, MeasurementView } from "~/lib/enrichment/series";
import { env } from "~/lib/env.server";
import { prisma } from "~/lib/prisma.server";

const NO_STORE = { "Cache-Control": "no-store" };

const STATUS: Record<ReviewFailureCode, number> = {
  conflict: 409,
  forbidden: 403,
  idempotency_conflict: 409,
  invalid: 400,
  not_found: 404,
  not_reviewable: 422,
  observation_not_found: 404,
  source_changed: 409,
  superseded: 409,
  unchanged: 409,
};

function parsePatientId(value?: string) {
  const patientId = Number(value);
  return Number.isInteger(patientId) && patientId > 0 ? patientId : null;
}

/** Only what the chart needs: no engine, hash, processing time or reviewer. */
function toView(item: CurrentMeasurement): MeasurementView {
  return {
    compositionVersionId: item.compositionVersionId,
    effectiveAt: item.effectiveAt,
    evidence: item.origin === "text-extraction" ? item.evidence : null,
    id: item.id,
    inputs: item.origin === "calculation" ? item.inputs : [],
    kind: item.kind,
    reviewState: item.reviewState,
    revision: item.review?.revision ?? 0,
    sourceVersionId: item.sourceVersionId,
    timeBasis: item.timeBasis,
    values: item.values,
  };
}

/** The measurements in force of a patient, for the charts. */
export async function loader({ params, request }: { params: { patientId?: string }; request: Request }) {
  await requireUserSession(request);
  const patientId = parsePatientId(params.patientId);
  const patient = patientId && (await prisma.patient.findUnique({ select: { id: true }, where: { id: patientId } }));
  if (!patient) {
    return Response.json({ error: "not_found" }, { headers: NO_STORE, status: 404 });
  }
  const [{ measurements, unreadable }, notes] = await Promise.all([getPatientMeasurements(patient.id), countUnreadNotes(patient.id)]);
  const body: MeasurementsResponse = {
    enabled: env.ENRICHMENT_ENABLED,
    incomplete: unreadable + notes.failed,
    measurements: measurements.map(toView),
    pending: env.ENRICHMENT_ENABLED ? notes.pending : 0,
  };
  return Response.json(body, { headers: NO_STORE });
}

/** Records one decision. The reviewer is the session's; the patient is the one of the address, never of the body. */
export async function action({ params, request }: { params: { patientId?: string }; request: Request }) {
  const auth = await requireUserSession(request);
  try {
    const raw: unknown = await request.json().catch(() => null);
    const review = parseReviewRequest({ ...(raw && typeof raw === "object" ? raw : {}), patientId: parsePatientId(params.patientId) });
    const result = await recordExtractionReview(review, { scope: auth.scope, userId: auth.user.id });
    return Response.json({ review: result.review }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof ReviewFailure) {
      return Response.json({ error: error.code }, { headers: NO_STORE, status: STATUS[error.code] });
    }
    console.error("[enrichment] review failed"); // a driver message can carry query parameters
    return Response.json({}, { headers: NO_STORE, status: 500 });
  }
}
