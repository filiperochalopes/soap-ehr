import { requireUserSession } from "~/lib/auth.server";
import { isDateValue } from "~/lib/agenda/agenda-date";
import { parseEventForm } from "~/lib/agenda/agenda-event";
import { deleteAgendaEvent, listAgenda, saveAgendaEvent } from "~/lib/agenda/agenda.server";
import { getTodayDateInputValue } from "~/lib/utils";
import { getUiTimeZone } from "~/lib/settings.server";

const NO_STORE = { "Cache-Control": "no-store" };

/** A agenda do dia ou da semana, para a janela de agenda. */
export async function loader({ request }: { request: Request }) {
  await requireUserSession(request);

  const params = new URL(request.url).searchParams;
  const timeZone = await getUiTimeZone();
  const requested = params.get("date") ?? "";
  const date = isDateValue(requested) ? requested : getTodayDateInputValue(timeZone);
  const view = params.get("view") === "week" ? "week" : "day";

  const agenda = await listAgenda({ date, timeZone, view });
  return Response.json({ ...agenda, date, timeZone, view }, { headers: NO_STORE });
}

/**
 * Salva ou exclui um evento. Responde JSON (`{ ok: true }` ou `{ error }`), nunca redireciona, para
 * a pessoa continuar no prontuário.
 */
/** 200 em caso de sucesso; senão o status do erro conhecido, ou 500. */
function statusOf(result: { ok: true } | { error: string; ok: false }, byError: Record<string, number>) {
  return result.ok ? 200 : (byError[result.error] ?? 500);
}

export async function action({ request }: { request: Request }) {
  const auth = await requireUserSession(request);
  const data = await request.formData();
  const intent = data.get("intent");

  if (intent === "delete") {
    const id = Number(data.get("appointmentId"));
    if (!Number.isInteger(id) || id <= 0) {
      return Response.json({ error: "not-found", ok: false }, { headers: NO_STORE, status: 404 });
    }

    const result = await deleteAgendaEvent(id, auth.user.id);
    return Response.json(result, { headers: NO_STORE, status: statusOf(result, { linked: 409, "not-found": 404 }) });
  }

  if (intent !== "save") {
    return Response.json({ error: "intent", ok: false }, { headers: NO_STORE, status: 400 });
  }

  const parsed = parseEventForm(data);
  if (!parsed.ok) {
    return Response.json(parsed, { headers: NO_STORE, status: 400 });
  }

  const result = await saveAgendaEvent(parsed.value, await getUiTimeZone(), auth.user.id);
  return Response.json(result, { headers: NO_STORE, status: statusOf(result, { "not-found": 404, patient: 400 }) });
}
