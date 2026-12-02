import { AppShell } from "~/components/app-shell";
import { requireUserSession } from "~/lib/auth.server";
import { getPatientPersonalDataPrivacy, getUiTimeZone } from "~/lib/settings.server";
import { getTodayDateInputValue } from "~/lib/utils";

export async function loader({ request }: { request: Request }) {
  const auth = await requireUserSession(request);
  const [patientPersonalDataPrivacy, timeZone] = await Promise.all([getPatientPersonalDataPrivacy(request), getUiTimeZone()]);
  // O dia de hoje no consultório, para a janela de agenda abrir e "Hoje" voltar nele.
  const today = getTodayDateInputValue(timeZone);
  return { patientPersonalDataPrivacy, today, user: auth.user };
}

export default function AppLayoutRoute() {
  return <AppShell />;
}
