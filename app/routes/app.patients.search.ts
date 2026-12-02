import { requireUserSession } from "~/lib/auth.server";
import { searchPatientRows } from "~/lib/patient-search.server";
import { getUiTimeZone } from "~/lib/settings.server";

/** Resultados da janela "Buscar paciente" (⌘K). Exige sessão; devolve só o que a lista mostra, com o identificador mascarado. */
export async function loader({ request }: { request: Request }) {
  await requireUserSession(request);

  const query = new URL(request.url).searchParams.get("q") ?? "";
  const result = await searchPatientRows(query.slice(0, 120), { timeZone: await getUiTimeZone() });

  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
}
