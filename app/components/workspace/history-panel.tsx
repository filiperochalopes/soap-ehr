import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  ALL_SECTIONS_ON,
  filterHistory,
  soapLetter,
  toggleSection,
  type HistoryToggle,
} from "~/lib/history-filter";
import type { ClinicalHistoryItem } from "~/components/clinical-history";
import { cn, formatDateTime } from "~/lib/utils";

const TOGGLES: Array<{ key: HistoryToggle; label: string; titleKey: string }> = [
  { key: "S", label: "S", titleKey: "history.sectionS" },
  { key: "O", label: "O", titleKey: "history.sectionO" },
  { key: "A", label: "A", titleKey: "history.sectionA" },
  { key: "P", label: "P", titleKey: "history.sectionP" },
  { key: "narrative", label: "+", titleKey: "history.narratives" },
];

/** Linha do tempo do paciente com o filtro [S] [O] [A] [P] [+]. Todos ligados por padrão; `+` são as notas narrativas. */
export function HistoryPanel(props: { notes: ClinicalHistoryItem[]; timeZone: string }) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState(ALL_SECTIONS_ON);
  const visible = useMemo(() => filterHistory(props.notes, filter), [props.notes, filter]);

  return (
    <div className="pt-4">
      <div className="flex items-center">
        <p className="font-mono text-sm uppercase tracking-widest text-term-muted">{t("history.title")}</p>
        <div aria-label={t("history.filter")} className="ml-auto flex gap-1" role="group">
          {TOGGLES.map((toggle) => (
            <button
              aria-pressed={filter[toggle.key]}
              className={cn(
                "grid size-6 place-items-center rounded border font-mono text-xs",
                filter[toggle.key]
                  ? "border-term-accent bg-term-accent text-term-accent-ink"
                  : "border-term-line text-term-muted hover:border-term-accent",
              )}
              key={toggle.key}
              onClick={() => setFilter((current) => toggleSection(current, toggle.key))}
              title={t(toggle.titleKey)}
              type="button"
            >
              {toggle.label}
            </button>
          ))}
        </div>
      </div>

      {visible.length ? (
        <ol className="ml-1 mt-4 border-l border-term-line">
          {visible.map((note) => (
            <li className="relative pb-4 pl-4" key={note.id}>
              <span className="absolute -left-1 top-2 size-2 rounded-full bg-term-accent" />
              <p className="flex items-center font-mono text-sm text-term-accent">
                {formatDateTime(note.encounteredAt, { timeZone: props.timeZone })}
                <span className="ml-2 text-term-muted">
                  · {note.kind === "soap" ? t("clinicalHistory.kindSoap") : t("clinicalHistory.kindNarrative")}
                </span>
              </p>
              <dl className="mt-1 space-y-1 text-sm">
                {note.sections.map((section, index) => (
                  <div className="flex gap-2" key={`${note.id}-${index}`}>
                    <dt className="w-4 shrink-0 font-mono text-term-muted">
                      {note.kind === "soap" ? (soapLetter(section.nodeId) ?? "·") : "+"}
                    </dt>
                    <dd className="whitespace-pre-wrap">{section.text}</dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-4 pl-4 text-sm text-term-muted">
          {props.notes.length ? t("history.noneSelected") : t("clinicalHistory.empty")}
        </p>
      )}
    </div>
  );
}
