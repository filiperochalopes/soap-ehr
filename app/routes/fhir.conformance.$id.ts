import { requireApiUser } from "~/lib/auth.server";
import { operationOutcome } from "~/lib/fhir/bundle";
import { fhirJson } from "~/lib/fhir/capability";
import { findConformanceResource } from "~/lib/fhir/conformance";

/** Serves CodeSystem, StructureDefinition and ValueSet: the type is the segment before the id. */
export async function loader({ params, request }: { params: { id?: string }; request: Request }) {
  await requireApiUser(request);
  const resource = findConformanceResource(new URL(request.url).pathname.split("/").at(-2) ?? "", params.id);
  return resource ? fhirJson(resource) : fhirJson(operationOutcome("error", "not-found", "Resource not found"), 404);
}
