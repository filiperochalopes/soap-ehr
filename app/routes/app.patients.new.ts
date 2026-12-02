import { requireUserSession } from "~/lib/auth.server";
import { createPatientDetails } from "~/lib/patient-details.server";

/**
 * Cadastra o paciente vindo da janela "Novo paciente". Responde JSON (`{ ok, patientId }` ou
 * `{ error }`) em vez de redirecionar, para o médico continuar no prontuário que está aberto.
 */
export async function action({ request }: { request: Request }) {
  const auth = await requireUserSession(request);

  const result = await createPatientDetails(await request.formData(), auth.user.id);
  return Response.json(result, { headers: { "Cache-Control": "no-store" }, status: "ok" in result ? 200 : 400 });
}
