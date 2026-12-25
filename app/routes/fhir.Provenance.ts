import { requireApiUser } from "~/lib/auth.server";
import { searchProvenanceBundle } from "~/lib/fhir/measurement-http.server";

export async function loader({ request }: { request: Request }) {
  await requireApiUser(request);
  return searchProvenanceBundle(new URL(request.url));
}
