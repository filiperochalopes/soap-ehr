import { requireUserSession } from "~/lib/auth.server";
import { mergePatientDetails } from "~/lib/patient-details.server";

/** Mescla o paciente da janela de detalhes no destino escolhido. Responde JSON, sem redirecionar. */
export async function action({ params, request }: { params: { patientId?: string }; request: Request }) {
  const auth = await requireUserSession(request);

  const patientId = Number(params.patientId);
  if (!Number.isInteger(patientId) || patientId <= 0) {
    return Response.json({ error: "Paciente não encontrado." }, { status: 404 });
  }

  const result = await mergePatientDetails(await request.formData(), auth.user.id, patientId);
  return Response.json(result, { headers: { "Cache-Control": "no-store" }, status: "ok" in result ? 200 : 400 });
}
