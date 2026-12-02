import { useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";

import { Icon } from "~/components/ui/icons";
import { useWindows } from "~/components/windows/window-provider";
import { formatEncounterDay } from "~/lib/encounter-date";
import { previewStore } from "~/lib/windows/preview";
import { PREVIEW_WINDOW_ID } from "~/lib/windows/window-state";
import { cn } from "~/lib/utils";

/** Botão "Pré-visualizar" da barra de ações do formulário. */
export function PreviewButton() {
  const { t } = useTranslation();
  const { open } = useWindows();

  return (
    <button
      className="flex h-10 items-center gap-2 rounded border border-term-line px-4 hover:border-term-accent"
      onClick={() => open(PREVIEW_WINDOW_ID)}
      type="button"
    >
      <Icon className="size-5" name="eye" />
      {t("preview.button")}
    </button>
  );
}

/**
 * Janela "Pré-visualizar atendimento": espelho somente leitura do que está sendo escrito (só as
 * seções com texto). Acompanha a digitação enquanto está aberta e não envia nada.
 */
export function PreviewWindowContent(props: { blur: boolean }) {
  const { t } = useTranslation();
  const snapshot = useSyncExternalStore(previewStore.subscribe, previewStore.get, () => null);

  if (!snapshot) {
    return <p className="p-6 text-term-muted">{t("preview.noRecord")}</p>;
  }

  const day = formatEncounterDay(snapshot.encounteredAt);
  const time = snapshot.encounteredAt.slice(11, 16);

  return (
    <article className="space-y-4 p-4">
      <p className="font-mono text-sm text-term-muted">
        <span className={cn(props.blur && "privacy-blur")}>{snapshot.patientLabel}</span>
        {day ? ` · ${day}${time ? `, ${time}` : ""}` : ""}
      </p>
      {snapshot.parts.length ? (
        snapshot.parts.map((part) => (
          <section key={part.num}>
            <p className="flex items-baseline gap-4 border-b border-term-line pb-1">
              <span className="font-mono text-xs text-term-muted">{part.num}</span>
              <span className="text-lg font-medium">{part.title}</span>
            </p>
            <p className="mt-2 whitespace-pre-wrap">{part.text}</p>
          </section>
        ))
      ) : (
        <p className="text-term-muted">{t("preview.empty")}</p>
      )}
      <p className="border-t border-term-line pt-2 font-mono text-xs text-term-faint">{t("preview.readOnly")}</p>
    </article>
  );
}
