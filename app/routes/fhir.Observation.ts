import { requireApiUser } from "~/lib/auth.server";
import { searchMeasurementBundle } from "~/lib/fhir/measurement-http.server";

export async function loader({ request }: { request: Request }) {
  await requireApiUser(request);
  return searchMeasurementBundle(new URL(request.url));
}
