import { requireApiUser } from "~/lib/auth.server";
import { readMeasurement } from "~/lib/fhir/measurement-http.server";

export async function loader({ params, request }: { params: { id?: string; vid?: string }; request: Request }) {
  await requireApiUser(request);
  return readMeasurement(params.id ?? "", params.vid ?? "");
}
