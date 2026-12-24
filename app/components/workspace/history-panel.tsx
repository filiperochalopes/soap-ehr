import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  ALL_SECTIONS_ON,
  revealSection,
  soapLetter,
  toggleSection,
  type HistoryToggle,
} from "~/lib/history-filter";
import type { ClinicalHistoryItem } from "~/components/clinical-history";
import { useToast } from "~/components/toast";
import { MeasurementsSection } from "~/components/workspace/measurements-section";
import { evidenceIn, type MeasurementView } from "~/lib/enrichment/series";
import { useMeasurements } from "~/lib/enrichment/use-measurements";
import { cn, formatDateTime } from "~/lib/utils";

const TOGGLES: Array<{ key: HistoryToggle; label: string; titleKey: string }> = [
  { key: "S", label: "S", titleKey: "history.sectionS" },
  { key: "O", label: "O", titleKey: "history.sectionO" },
  { key: "A", label: "A", titleKey: "history.sectionA" },
  { key: "P", label: "P", titleKey: "history.sectionP" },
  { key: "narrative", label: "+", titleKey: "history.narratives" },
];

/**
 * Medidas do paciente e linha do tempo com o filtro [S] [O] [A] [P] [+]. Todos ligados por padrão; `+` são as notas
 * narrativas. As medidas são carregadas à parte: uma falha nelas não afeta o histórico nem o texto em edição.
 */
export function HistoryPanel(props: { notes: ClinicalHistoryItem[]; patientId: number; timeZone: string }) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState(ALL_SECTIONS_ON);
  const { showToast } = useToast();
  const measurements = useMeasurements(props.patientId, props.notes.map((note) => note.id).join());
  const [highlight, setHighlight] = useState<MeasurementView | null>(null);
  const [scrollTo, setScrollTo] = useState(0);
  const markRef = useRef<HTMLElement>(null);
  const target = useMemo(
    () => (highlight?.evidence ? { nodeId: highlight.evidence.nodeId, noteId: highlight.sourceVersionId } : null),
    [highlight],
  );
  const visible = useMemo(() => revealSection(props.notes, filter, target), [props.notes, filter, target]);
  const evidence = highlight ? evidenceIn(props.notes, highlight) : null;

  useEffect(() => {
    if (scrollTo) {
      const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      markRef.current?.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "center" });
      markRef.current?.focus({ preventScroll: true });
    }
  }, [scrollTo]);

  const { data } = measurements;
  const showMeasurements = measurements.failed || Boolean(data && (data.enabled || data.measurements.length || data.incomplete));

  return (
    <div>
      {showMeasurements ? (
        <MeasurementsSection
          data={data ?? { incomplete: 0, measurements: [], pending: 0 }}
          failed={measurements.failed}
          notes={props.notes}
          onHighlight={(item, reveal) => {
            setHighlight(item);
            if (reveal) {
              setScrollTo((count) => count + 1);
            }
          }}
          onNotice={(message, tone) => showToast({ message, tone })}
          onReload={() => void measurements.reload()}
          review={measurements.review}
          timeZone={props.timeZone}
          waiting={measurements.waiting}
        />
      ) : null}
      <div className="flex items-center pt-4">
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
                    <dd className="whitespace-pre-wrap">
                      {evidence && target?.noteId === note.id && target.nodeId === section.nodeId ? (
                        <>
                          {evidence.before}
                          <mark className="rounded bg-term-accent text-term-accent-ink" ref={markRef} tabIndex={-1}>
                            {evidence.mark}
                          </mark>
                          {evidence.after}
                        </>
                      ) : (
                        section.text
                      )}
                    </dd>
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
