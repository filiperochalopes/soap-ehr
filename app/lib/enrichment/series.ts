/**
 * What the charts show, computed from the measurements the server sent. Pure and free of server code, so it runs in the
 * browser and in the tests. Nothing here judges a value: there are no reference ranges and no colour for "abnormal".
 */
import { archetypeOf, LAB_KINDS, MEASUREMENT_KINDS, type MeasurementKind } from "./catalog";

/** One measurement in force, as the browser receives it. The snippet is not in it: the note on screen has the text. */
export type MeasurementView = {
  compositionVersionId: string;
  effectiveAt: string;
  /** Null for a calculation. */
  evidence: { end: number; nodeId: string; start: number } | null;
  id: string;
  /** Ids of the measurements a calculation came from. */
  inputs: string[];
  kind: MeasurementKind;
  reviewState: "unverified" | "verified";
  /** Number of decisions so far; what a new decision has to be based on. */
  revision: number;
  sourceVersionId: string;
  timeBasis: "document-date" | "encounter";
  values: Array<{ component: string; unit: string; value: number }>;
};

export type MeasurementsResponse = {
  /** Whether new notes are being read. Off and with nothing stored, the section does not even appear. */
  enabled: boolean;
  /** Notes or enrichments that could not be read: the series may be missing something. */
  incomplete: number;
  measurements: MeasurementView[];
  /** Notes saved and not read yet. */
  pending: number;
};

export type Series = { kind: MeasurementKind; lab: boolean; label: string; points: MeasurementView[] };

const LABS = new Set<MeasurementKind>(LAB_KINDS);
const SHORT_LABELS: Partial<Record<MeasurementKind, string>> = {
  abdominal_circumference: "Abdome",
  blood_pressure: "PA",
  body_mass_index: "IMC",
  body_temperature: "Temperatura",
  capillary_glucose: "HGT",
  free_t4: "T4L",
  hba1c: "HbA1c",
  hdl_cholesterol: "HDL",
  heart_rate: "FC",
  ldl_cholesterol: "LDL",
  oxygen_saturation: "SpO₂",
  respiratory_rate: "FR",
  vitamin_b12: "B12",
  vitamin_d: "Vitamina D",
  waist_circumference: "Cintura",
};

export function shortLabel(kind: MeasurementKind) {
  return SHORT_LABELS[kind] ?? archetypeOf(kind).label;
}

/** One series per kind, in catalog order, each by clinical time. Waist and abdomen, or two tests, never share one. */
export function toSeries(measurements: readonly MeasurementView[], filter: { onlyVerified: boolean; since: string | null }): Series[] {
  const shown = measurements.filter(
    (item) => (!filter.onlyVerified || item.reviewState === "verified") && (!filter.since || item.effectiveAt >= filter.since),
  );
  return MEASUREMENT_KINDS.flatMap((kind) => {
    const points = shown
      .filter((item) => item.kind === kind)
      .sort((a, b) => a.effectiveAt.localeCompare(b.effectiveAt) || a.id.localeCompare(b.id));
    return points.length ? [{ kind, lab: LABS.has(kind), label: archetypeOf(kind).label, points }] : [];
  });
}

const DISPLAY_UNITS: Record<string, string> = {
  "10*3/uL": "mil/µL",
  Cel: "°C",
  "kg/m2": "kg/m²",
  "m[IU]/L": "mUI/L",
  "meq/L": "mEq/L",
  "mm[Hg]": "mmHg",
};

export function displayUnit(kind: MeasurementKind) {
  if (kind === "heart_rate") {
    return "bpm";
  }
  if (kind === "respiratory_rate") {
    return "irpm";
  }
  const unit = archetypeOf(kind).values[0]!.unit;
  return DISPLAY_UNITS[unit] ?? unit;
}

/** As written, up to two decimals; the calculated index with one, which is how it is read. */
export function formatValue(measurement: Pick<MeasurementView, "kind" | "values">) {
  const digits = measurement.kind === "body_mass_index" ? 1 : 2;
  const number = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: digits });
  return measurement.values.map((item) => number.format(item.value)).join("/");
}

export type ChartMark = { dots: Array<{ component: string; y: number }>; id: string; x: number };
export type ChartLayout = { lines: string[]; marks: ChartMark[]; ticks: Array<{ value: number; y: number }> };

/** Round steps (1, 2, 5 times a power of ten) that cover the values. */
function axis(min: number, max: number) {
  const span = max - min || Math.abs(max) * 0.1 || 1;
  const power = 10 ** Math.floor(Math.log10(span / 3));
  const step = [1, 2, 5, 10].map((factor) => factor * power).find((candidate) => span / candidate <= 3)!;
  const first = Math.floor(min / step);
  const last = Math.max(Math.ceil(max / step), first + 1);
  return Array.from({ length: last - first + 1 }, (_, index) => Number(((first + index) * step).toPrecision(12)));
}

export type ChartBox = { bottom: number; left: number; right: number; top: number };
const SAME_PLACE = 16; // closer than this, two marks cannot be told apart or clicked

/** Positions of the marks inside `box`. Readings at the same instant are set side by side, so each can be selected. */
export function layoutChart(points: readonly MeasurementView[], box: ChartBox): ChartLayout {
  if (points.length === 0) {
    return { lines: [], marks: [], ticks: [] };
  }
  const values = points.flatMap((point) => point.values.map((item) => item.value));
  const scale = axis(Math.min(...values), Math.max(...values));
  const [low, high] = [scale[0]!, scale.at(-1)!];
  const y = (value: number) => box.bottom - ((value - low) / (high - low)) * (box.bottom - box.top);
  const times = points.map((point) => Date.parse(point.effectiveAt));
  const [start, end] = [Math.min(...times), Math.max(...times)];
  const place = (time: number) => (end === start ? (box.left + box.right) / 2 : box.left + ((time - start) / (end - start)) * (box.right - box.left));

  const marks: ChartMark[] = points.map((point, index) => {
    const twins = points.filter((_, other) => times[other] === times[index]);
    const reach = ((twins.length - 1) / 2) * SAME_PLACE;
    // the whole group moves in from the edge, so its marks keep their distance
    const centre = Math.max(box.left + reach, Math.min(box.right - reach, place(times[index]!)));
    return {
      dots: point.values.map((item) => ({ component: item.component, y: y(item.value) })),
      id: point.id,
      x: centre - reach + twins.indexOf(point) * SAME_PLACE,
    };
  });
  const lines = marks[0]!.dots.map((_, component) => marks.map((mark) => `${mark.x.toFixed(1)},${mark.dots[component]!.y.toFixed(1)}`).join(" "));
  return { lines, marks, ticks: scale.map((value) => ({ value, y: y(value) })) };
}

export type EvidenceText = { after: string; before: string; mark: string };

/**
 * The untouched text around a reading, or null when the note on screen is not the exact one it came from. Never looks
 * the snippet up by its words: the same words can be there twice.
 */
export function evidenceIn(
  notes: ReadonlyArray<{ id: string; sections: ReadonlyArray<{ nodeId: string; text: string }> }>,
  measurement: Pick<MeasurementView, "evidence" | "sourceVersionId">,
): EvidenceText | null {
  const { evidence } = measurement;
  const section = evidence && notes.find((note) => note.id === measurement.sourceVersionId)?.sections.find((item) => item.nodeId === evidence.nodeId);
  if (!evidence || !section || evidence.start < 0 || evidence.start >= evidence.end || evidence.end > section.text.length) {
    return null;
  }
  return {
    after: section.text.slice(evidence.end),
    before: section.text.slice(0, evidence.start),
    mark: section.text.slice(evidence.start, evidence.end),
  };
}

/** A few words on each side, cut between words, for the card next to the chart. */
export function excerpt({ after, before, mark }: EvidenceText, size = 60): EvidenceText {
  const head = before.length > size ? `…${before.slice(-size).replace(/^\S*\s/, "")}` : before;
  const tail = after.length > size ? `${after.slice(0, size).replace(/\s\S*$/, "")}…` : after;
  return { after: tail, before: head, mark };
}
