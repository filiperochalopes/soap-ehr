import { useTranslation } from "react-i18next";

import { SEARCH_WINDOW_ID, SearchWindowContent } from "~/components/windows/search-window";
import { WindowFrame } from "~/components/windows/window-frame";
import { useWindows } from "~/components/windows/window-provider";

/**
 * Desenha as janelas abertas. Cada tipo de janela é reconhecido pelo id; as demais (detalhes,
 * agenda, pré-visualização) entram aqui conforme forem construídas.
 */
export function WindowHost(props: { blurPatientPersonalData: boolean }) {
  const { t } = useTranslation();
  const { windows } = useWindows();

  return (
    <>
      {windows.map((entry) => {
        if (entry.id === SEARCH_WINDOW_ID) {
          return (
            <WindowFrame entry={entry} key={entry.id} title={t("search.title")} width={640}>
              <SearchWindowContent blur={props.blurPatientPersonalData} />
            </WindowFrame>
          );
        }

        return null;
      })}
    </>
  );
}
