import { useEffect } from "react";
import { useTranslation } from "react-i18next";

import { Icon } from "~/components/ui/icons";
import { useWindows } from "~/components/windows/window-provider";
import { NEW_PATIENT_WINDOW_ID, SEARCH_WINDOW_ID } from "~/lib/windows/window-state";

/**
 * Tela inicial: nenhum prontuário aberto. A busca já abre sobre ela, porque o primeiro passo é
 * sempre escolher um paciente; fechada a busca, os botões levam ao mesmo lugar.
 */
export default function HomeRoute() {
  const { t } = useTranslation();
  const { open } = useWindows();

  useEffect(() => {
    open(SEARCH_WINDOW_ID);
    // Só ao chegar: reabrir a cada render prenderia a janela aberta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <section className="grid h-full place-items-center p-8 text-center">
      <div className="space-y-4">
        <p className="text-term-muted">{t("home.empty")}</p>
        <div className="flex flex-wrap justify-center gap-2">
          <button
            className="flex h-10 items-center gap-2 rounded border border-term-line px-4 hover:border-term-accent"
            onClick={() => open(SEARCH_WINDOW_ID)}
            type="button"
          >
            <Icon className="size-5" name="search" />
            {t("home.search")}
          </button>
          <button
            className="flex h-10 items-center gap-2 rounded border border-term-line px-4 hover:border-term-accent"
            onClick={() => open(NEW_PATIENT_WINDOW_ID)}
            type="button"
          >
            <Icon className="size-5" name="plus" />
            {t("patientNew.action")}
          </button>
        </div>
        <p className="font-mono text-xs text-term-faint">{t("home.hint")}</p>
      </div>
    </section>
  );
}

export const handle = { workspace: true };
