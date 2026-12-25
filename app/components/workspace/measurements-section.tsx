import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Icon } from "~/components/ui/icons";
import type { MeasurementKind } from "~/lib/enrichment/catalog";
import type { ReviewDecision } from "~/lib/enrichment/review";
import {
  displayUnit,
  evidenceIn,
  excerpt,
  formatValue,
  layoutChart,
  shortLabel,
  toSeries,
  type MeasurementView,
  type Series,
} from "~/lib/enrichment/series";
import type { ReviewOutcome } from "~/lib/enrichment/use-measurements";
import { cn, formatDateTime } from "~/lib/utils";

type Note = { id: string; sections: Array<{ nodeId: string; text: string }> };
type Format = (item: MeasurementView) => string;

const WIDTH = 360;
const HEIGHT = 168;
const BOX = { bottom: 136, left: 48, right: 344, top: 16 };

/** Only the day is known for a result; the consultation also has its hour. */
function useWhen(timeZone: string): Format {
  return (item) =>
    item.timeBasis === "document-date"
      ? new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: "UTC" }).format(new Date(item.effectiveAt))
      : formatDateTime(item.effectiveAt, { timeZone });
}

/**
 * One series. Fill and line never change with the review: what is not verified only gains a thin dashed ring, which says
 * nothing about the value being high or low.
 */
export function MeasurementChart(props: { describe: Format; onSelect: (id: string) => void; selectedId: string | null; series: Series; when: Format }) {
  const { lines, marks, ticks } = layoutChart(props.series.points, BOX);
  const points = props.series.points;
  return (
    <svg aria-label={props.series.label} className="mt-2 w-full" role="group" viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
      {ticks.map((tick) => (
        <g key={tick.value}>
          <line className="stroke-term-line" strokeWidth="1" x1={BOX.left} x2={BOX.right} y1={tick.y} y2={tick.y} />
          <text className="fill-term-muted font-mono" fontSize="11" textAnchor="end" x={BOX.left - 12} y={tick.y + 4}>
            {tick.value.toLocaleString("pt-BR")}
          </text>
        </g>
      ))}
      <text className="fill-term-muted font-mono" fontSize="11" x={BOX.left} y={HEIGHT - 8}>
        {props.when(points[0]!).slice(0, 10).replace(",", "")}
      </text>
      {points.length > 1 ? (
        <text className="fill-term-muted font-mono" fontSize="11" textAnchor="end" x={BOX.right} y={HEIGHT - 8}>
          {props.when(points.at(-1)!).slice(0, 10).replace(",", "")}
        </text>
      ) : null}
      {lines.map((line, index) => (
        <polyline className="fill-none stroke-term-accent" key={index} points={line} strokeDasharray={index ? "4 3" : undefined} strokeOpacity="0.7" strokeWidth="1.5" />
      ))}
      {marks.map((mark, index) => {
        const point = points[index]!;
        const selected = mark.id === props.selectedId;
        return (
          <g
            aria-label={props.describe(point)}
            aria-pressed={selected}
            className="group cursor-pointer outline-none"
            data-review={point.reviewState}
            key={mark.id}
            onClick={() => props.onSelect(mark.id)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                props.onSelect(mark.id);
              }
            }}
            role="button"
            tabIndex={0}
          >
            <title>{props.describe(point)}</title>
            {mark.dots.length > 1 ? (
              <line className="stroke-term-accent" strokeOpacity="0.5" strokeWidth="1" x1={mark.x} x2={mark.x} y1={mark.dots[0]!.y} y2={mark.dots[1]!.y} />
            ) : null}
            {mark.dots.map((dot) => (
              <g key={dot.component}>
                <circle cx={mark.x} cy={dot.y} fill="transparent" r="12" />
                {selected ? <circle className="fill-term-accent" cx={mark.x} cy={dot.y} fillOpacity="0.3" r="11" /> : null}
                <circle className="fill-term-accent" cx={mark.x} cy={dot.y} r="4" />
                {point.reviewState === "unverified" ? (
                  <circle className="fill-none stroke-term-danger" cx={mark.x} cy={dot.y} r="7" strokeDasharray="3 2" strokeWidth="1.25" />
                ) : null}
                <circle className="fill-none stroke-transparent group-focus-visible:stroke-term-ink" cx={mark.x} cy={dot.y} r="10" strokeWidth="2" />
              </g>
            ))}
          </g>
        );
      })}
    </svg>
  );
}

/** One selected value: what it is, the exact words it came from and, for who wants to, the decision. */
export function MeasurementDetail(props: {
  all: readonly MeasurementView[];
  busy: boolean;
  item: MeasurementView;
  notes: Note[];
  onClose: () => void;
  onReview: (decision: ReviewDecision) => void;
  onSelect: (id: string) => void;
  onShowInNote: () => void;
  when: Format;
}) {
  const { t } = useTranslation();
  const { item } = props;
  const evidence = evidenceIn(props.notes, item);
  const cut = evidence && excerpt(evidence);
  const calculated = item.evidence === null;
  const verified = item.reviewState === "verified";
  return (
    <section aria-label={t("measurements.detail")} className="mt-4 rounded border border-term-line bg-term-panel p-4 text-sm">
      <div className="flex items-start gap-2">
        <div>
          <p className="text-lg font-medium" tabIndex={-1}>
            {shortLabel(item.kind)} {formatValue(item)} <span className="text-sm text-term-muted">{displayUnit(item.kind)}</span>
          </p>
          <p className="font-mono text-xs text-term-muted">
            {props.when(item)}
            {item.timeBasis === "document-date" ? ` · ${t("measurements.examDate")}` : ""}
          </p>
        </div>
        <button
          aria-label={t("measurements.close")}
          className="ml-auto grid size-8 place-items-center rounded text-term-muted hover:bg-term-raised hover:text-term-ink"
          onClick={props.onClose}
          type="button"
        >
          <Icon className="size-5" name="x" />
        </button>
      </div>
      <p className="mt-2 font-mono text-xs">
        {calculated
          ? t(verified ? "measurements.calculatedVerified" : "measurements.calculatedPending")
          : t(verified ? "measurements.extractedVerified" : "measurements.extractedPending")}
      </p>

      {calculated ? (
        <ul className="mt-2 flex flex-wrap gap-2">
          {item.inputs.flatMap((id) => {
            const input = props.all.find((candidate) => candidate.id === id);
            return input
              ? [
                  <li key={id}>
                    <button className="button-secondary" onClick={() => props.onSelect(id)} type="button">
                      {shortLabel(input.kind)} {formatValue(input)} {displayUnit(input.kind)}
                    </button>
                  </li>,
                ]
              : [];
          })}
        </ul>
      ) : (
        <>
          {cut ? (
            <blockquote className="mt-2 whitespace-pre-wrap border-l-2 border-term-line pl-2 text-term-muted">
              {cut.before}
              <mark className="rounded bg-term-accent px-1 text-term-accent-ink">{cut.mark}</mark>
              {cut.after}
            </blockquote>
          ) : (
            <p className="mt-2 text-term-warn" role="alert">
              {t("measurements.noEvidence")}
            </p>
          )}
          {verified ? null : <p className="mt-2 text-xs text-term-muted">{t("measurements.warning")}</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            {verified ? null : (
              <button className="button-primary" disabled={props.busy || !cut} onClick={() => props.onReview("verified")} type="button">
                {t("measurements.verify")}
              </button>
            )}
            <button className="button-secondary" disabled={props.busy || !cut} onClick={() => props.onReview("rejected")} type="button">
              {t("measurements.reject")}
            </button>
            {cut ? (
              <button className="button-secondary" onClick={props.onShowInNote} type="button">
                {t("measurements.showInNote")}
              </button>
            ) : null}
          </div>
        </>
      )}
    </section>
  );
}

/** Charts of the patient's measurements at the top of the history. Reviewing is offered, never asked for. */
export function MeasurementsSection(props: {
  data: { incomplete: number; measurements: MeasurementView[]; pending: number };
  failed: boolean;
  notes: Note[];
  onHighlight: (item: MeasurementView | null, reveal: boolean) => void;
  onNotice: (message: string, tone: "error" | "success") => void;
  onReload: () => void;
  review: (item: MeasurementView, decision: ReviewDecision) => Promise<ReviewOutcome>;
  timeZone: string;
  /** Still looking for a note saved a moment ago. */
  waiting: boolean;
}) {
  const { t } = useTranslation();
  const when = useWhen(props.timeZone);
  const { measurements } = props.data;
  const [kind, setKind] = useState<MeasurementKind | null>(null);
  const [selected, setSelected] = useState<MeasurementView | null>(null);
  const [rejected, setRejected] = useState<MeasurementView | null>(null);
  const [onlyVerified, setOnlyVerified] = useState(false);
  const [lastYear, setLastYear] = useState(false);
  const [busy, setBusy] = useState(false);
  const detailRef = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const since = useMemo(() => (lastYear ? new Date(Date.now() - 365 * 86_400_000).toISOString() : null), [lastYear]);
  const series = useMemo(() => toSeries(measurements, { onlyVerified, since }), [measurements, onlyVerified, since]);
  const current = series.find((item) => item.kind === kind) ?? series[0];
  // after a refresh the selection follows the id: gone from the server, gone from the screen
  const item = selected ? measurements.find((candidate) => candidate.id === selected.id) : undefined;

  // the card opens below the chart: bring it, with its buttons, into the panel without leaving the chart behind
  const openId = item?.id;
  useEffect(() => {
    if (openId) {
      const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      detailRef.current?.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "nearest" });
    }
  }, [openId]);

  const describe: Format = (point) =>
    `${shortLabel(point.kind)} ${formatValue(point)} ${displayUnit(point.kind)}, ${when(point)}, ${t(
      point.reviewState === "verified" ? "measurements.stateVerified" : "measurements.statePending",
    )}`;

  function select(id: string | null) {
    const next = measurements.find((candidate) => candidate.id === id) ?? null;
    setSelected(next);
    setRejected(null);
    if (next) {
      setKind(next.kind);
    }
    props.onHighlight(next, false);
  }

  async function decide(target: MeasurementView, decision: ReviewDecision) {
    setBusy(true);
    const outcome = await props.review(target, decision);
    if (!alive.current) {
      return; // another patient is on screen
    }
    setBusy(false);
    if (!outcome.ok) {
      const known = ["conflict", "network", "source_changed", "superseded", "unchanged"].includes(outcome.code);
      props.onNotice(t(`measurements.errors.${known ? outcome.code : "other"}`), "error");
      return;
    }
    if (decision === "rejected") {
      setSelected(null);
      setRejected({ ...target, revision: target.revision + 1 });
      props.onHighlight(null, false);
    } else {
      setRejected(null);
      setSelected(target);
    }
  }

  const groups = [
    { items: series.filter((entry) => !entry.lab), key: "vitals" },
    { items: series.filter((entry) => entry.lab), key: "labs" },
  ].filter((group) => group.items.length);

  const detail = (
    <div aria-live="polite" ref={detailRef}>
      {item ? (
        <MeasurementDetail
          all={measurements}
          busy={busy}
          item={item}
          notes={props.notes}
          onClose={() => select(null)}
          onReview={(decision) => void decide(item, decision)}
          onSelect={select}
          onShowInNote={() => props.onHighlight(item, true)}
          when={when}
        />
      ) : rejected ? (
        <p className="mt-4 rounded border border-term-line p-4 text-sm">
          {t("measurements.rejectedNotice", { value: `${shortLabel(rejected.kind)} ${formatValue(rejected)}` })}{" "}
          <button className="underline" disabled={busy} onClick={() => void decide(rejected, "verified")} type="button">
            {t("measurements.undoReject")}
          </button>
        </p>
      ) : null}
    </div>
  );

  return (
    <section aria-label={t("measurements.title")} className="border-b border-term-line pb-6 pt-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-auto font-mono text-sm uppercase tracking-widest text-term-muted">{t("measurements.title")}</h3>
        {[
          { active: lastYear, label: t("measurements.lastYear"), toggle: () => setLastYear((value) => !value) },
          { active: onlyVerified, label: t("measurements.onlyVerified"), toggle: () => setOnlyVerified((value) => !value) },
        ].map((filter) => (
          <button
            aria-pressed={filter.active}
            className={cn(
              "h-6 rounded border px-2 font-mono text-xs",
              filter.active ? "border-term-accent bg-term-accent text-term-accent-ink" : "border-term-line text-term-muted hover:border-term-accent",
            )}
            key={filter.label}
            onClick={filter.toggle}
            type="button"
          >
            {filter.label}
          </button>
        ))}
      </div>

      {props.failed ? (
        <p className="mt-2 text-sm text-term-warn" role="alert">
          {t("measurements.loadFailed")}{" "}
          <button className="underline" onClick={props.onReload} type="button">
            {t("measurements.retry")}
          </button>
        </p>
      ) : null}
      {props.data.pending ? <p className="mt-2 text-sm text-term-muted">{t(props.waiting ? "measurements.pending" : "measurements.unread", { count: props.data.pending })}</p> : null}
      {props.data.incomplete ? (
        <p className="mt-2 text-sm text-term-warn">{t("measurements.incomplete")}</p>
      ) : null}

      {groups.map((group) => (
        <div aria-label={t(`measurements.${group.key}`)} className="mt-4 flex flex-wrap gap-1" key={group.key} role="group">
          {group.items.map((entry) => (
            <button
              aria-pressed={entry.kind === current?.kind}
              className={cn(
                "h-8 rounded border px-2 text-sm",
                entry.kind === current?.kind ? "border-term-accent text-term-ink" : "border-term-line text-term-muted hover:border-term-accent",
              )}
              key={entry.kind}
              onClick={() => {
                select(null);
                setKind(entry.kind);
              }}
              title={`${entry.label} · ${when(entry.points.at(-1)!)}`}
              type="button"
            >
              {shortLabel(entry.kind)} <span className="font-mono text-xs">{formatValue(entry.points.at(-1)!)}</span>
            </button>
          ))}
        </div>
      ))}

      {current ? (
        <>
          <p className="mt-4 text-sm font-medium">
            {current.label} <span className="font-normal text-term-muted">({displayUnit(current.kind)})</span>
          </p>
          <MeasurementChart describe={describe} onSelect={select} selectedId={item?.id ?? null} series={current} when={when} />
          {detail}
          {current.points.some((point) => point.reviewState === "unverified") ? (
            <p className="mt-2 flex items-center gap-2 text-xs text-term-muted">
              <svg aria-hidden="true" className="size-4 shrink-0" viewBox="0 0 16 16">
                <circle className="fill-term-accent" cx="8" cy="8" r="4" />
                <circle className="fill-none stroke-term-danger" cx="8" cy="8" r="7" strokeDasharray="3 2" strokeWidth="1.25" />
              </svg>
              {t("measurements.legend")}
            </p>
          ) : null}
          <details className="mt-2 text-sm">
            <summary className="cursor-pointer text-term-muted">{t("measurements.list", { count: current.points.length })}</summary>
            <ol className="mt-2 max-h-40 overflow-y-auto">
              {[...current.points].reverse().map((point) => (
                <li key={point.id}>
                  <button
                    aria-pressed={point.id === item?.id}
                    className="flex w-full gap-2 rounded px-2 py-1 text-left hover:bg-term-raised"
                    onClick={() => select(point.id)}
                    type="button"
                  >
                    <span className="font-mono text-term-muted">{when(point)}</span>
                    <span>{formatValue(point)}</span>
                    <span className="ml-auto text-xs text-term-muted">
                      {t(point.reviewState === "verified" ? "measurements.stateVerified" : "measurements.statePending")}
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          </details>
        </>
      ) : measurements.length ? (
        <p className="mt-4 text-sm text-term-muted">{t("measurements.nothingInFilter")}</p>
      ) : props.failed || props.data.pending ? null : (
        <p className="mt-4 text-sm text-term-muted">{t("measurements.empty")}</p>
      )}
      {current ? null : detail}
    </section>
  );
}
