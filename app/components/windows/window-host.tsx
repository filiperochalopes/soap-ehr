import { useTranslation } from "react-i18next";

import { AgendaWindowContent } from "~/components/windows/agenda-window";
import { PreviewWindowContent } from "~/components/windows/preview-window";
import { PatientDetailsContent } from "~/components/windows/patient-details-window";
import { SearchWindowContent } from "~/components/windows/search-window";
import { WindowFrame } from "~/components/windows/window-frame";
import { useWindows } from "~/components/windows/window-provider";
import {
  AGENDA_WINDOW_ID,
  NEW_PATIENT_WINDOW_ID,
  PREVIEW_WINDOW_ID,
  parsePatientWindowId,
  SEARCH_WINDOW_ID,
} from "~/lib/windows/window-state";

/**
 * Desenha as janelas abertas. Cada tipo de janela é reconhecido pelo id.
 */
export function WindowHost(props: { blurPatientPersonalData: boolean; today: string }) {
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

        if (entry.id === AGENDA_WINDOW_ID) {
          return (
            <WindowFrame entry={entry} key={entry.id} title={t("agenda.title")} width={1040}>
              <AgendaWindowContent blur={props.blurPatientPersonalData} today={props.today} />
            </WindowFrame>
          );
        }

        if (entry.id === PREVIEW_WINDOW_ID) {
          return (
            <WindowFrame entry={entry} key={entry.id} title={t("preview.title")} width={720}>
              <PreviewWindowContent blur={props.blurPatientPersonalData} />
            </WindowFrame>
          );
        }

        if (entry.id === NEW_PATIENT_WINDOW_ID) {
          return (
            <WindowFrame entry={entry} key={entry.id} title={t("patientNew.title")} width={640}>
              <PatientDetailsContent blur={props.blurPatientPersonalData} patientId={null} windowId={entry.id} />
            </WindowFrame>
          );
        }

        const patientId = parsePatientWindowId(entry.id);
        if (patientId) {
          return (
            <WindowFrame entry={entry} key={entry.id} title={t("patientDetails.title")} width={640}>
              <PatientDetailsContent blur={props.blurPatientPersonalData} patientId={patientId} windowId={entry.id} />
            </WindowFrame>
          );
        }

        return null;
      })}
    </>
  );
}
