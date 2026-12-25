import { requireApiUser } from "~/lib/auth.server";
import { operationOutcome } from "~/lib/fhir/bundle";
import { fhirJson } from "~/lib/fhir/capability";
import { parseMeasurementFhirId } from "~/lib/fhir/ids";
import { readMeasurement } from "~/lib/fhir/measurement-http.server";
import { getFhirStore } from "~/lib/fhir/store.server";

export async function loader({
  params,
  request,
}: {
  params: { id?: string };
  request: Request;
}) {
  await requireApiUser(request);

  if (params.id && parseMeasurementFhirId(params.id)) {
    return readMeasurement(params.id);
  }

  const resource = params.id
    ? await getFhirStore().getRelatedResource("Observation", params.id)
    : null;
  if (!resource) {
    return fhirJson(operationOutcome("error", "not-found", "Observation not found"), 404);
  }

  return fhirJson(resource);
}
