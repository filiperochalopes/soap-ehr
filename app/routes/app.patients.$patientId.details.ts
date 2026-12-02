import { requireUserSession } from "~/lib/auth.server";
import { loadPatientDetails, savePatientDetails } from "~/lib/patient-details.server";

function parsePatientId(value?: string) {
  const patientId = Number(value);
  return Number.isInteger(patientId) && patientId > 0 ? patientId : null;
}

/** Cadastro do paciente para a janela de detalhes. */
export async function loader({ params, request }: { params: { patientId?: string }; request: Request }) {
  await requireUserSession(request);

  const patientId = parsePatientId(params.patientId);
  const details = patientId ? await loadPatientDetails(patientId) : null;
  if (!details) {
    return Response.json({ error: "Paciente não encontrado." }, { headers: { "Cache-Control": "no-store" }, status: 404 });
  }

  return Response.json(details, { headers: { "Cache-Control": "no-store" } });
}

/**
 * Salva o cadastro vindo da janela. Responde JSON (`{ ok: true }` ou `{ error }`) em vez de
 * redirecionar, para o médico continuar no prontuário.
 */
export async function action({ params, request }: { params: { patientId?: string }; request: Request }) {
  const auth = await requireUserSession(request);

  const patientId = parsePatientId(params.patientId);
  if (!patientId) {
    return Response.json({ error: "Paciente não encontrado." }, { status: 404 });
  }

  const result = await savePatientDetails(await request.formData(), auth.user.id, patientId);
  return Response.json(result, { headers: { "Cache-Control": "no-store" }, status: "ok" in result ? 200 : 400 });
}
