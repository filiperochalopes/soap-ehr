import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";

import { Icon } from "~/components/ui/icons";
import { useToast } from "~/components/toast";
import { useDraftGuard } from "~/components/windows/draft-guard";
import { formatLongDate, shiftDate } from "~/lib/agenda/agenda-date";
import {
  APPOINTMENT_STATUSES,
  DEFAULT_APPOINTMENT_TYPE,
  parseEventForm,
  type AgendaEventError,
} from "~/lib/agenda/agenda-event";
import type { AgendaDay, AgendaItem, AgendaView } from "~/lib/agenda/agenda.server";
import { fetchJson } from "~/lib/fetch-json";
import type { PatientSearchRow } from "~/lib/patient-search-view";
import { cn } from "~/lib/utils";

type AgendaData = { date: string; days: AgendaDay[]; timeZone: string; total: number; view: AgendaView };

type Load = { status: "error" } | { status: "loading" } | { data: AgendaData; status: "ready" };

type Form = {
  appointmentId: number | null;
  appointmentType: string;
  date: string;
  end: string;
  patientId: number | null;
  patientName: string;
  start: string;
  status: string;
};

const NEW_EVENT_START = "09:00";
const NEW_EVENT_END = "09:30";

function blankForm(date: string): Form {
  return {
    appointmentId: null,
    appointmentType: DEFAULT_APPOINTMENT_TYPE,
    date,
    end: NEW_EVENT_END,
    patientId: null,
    patientName: "",
    start: NEW_EVENT_START,
    status: "booked",
  };
}

function formFromItem(item: AgendaItem): Form {
  return {
    appointmentId: item.id,
    appointmentType: item.type,
    date: item.date,
    end: item.end,
    patientId: item.patientId,
    patientName: item.patientName,
    start: item.start,
    status: item.status,
  };
}

function toFormData(form: Form, intent: "save") {
  const data = new FormData();
  data.set("intent", intent);
  data.set("appointmentId", form.appointmentId ? String(form.appointmentId) : "");
  data.set("appointmentType", form.appointmentType);
  data.set("patientId", form.patientId ? String(form.patientId) : "");
  data.set("date", form.date);
  data.set("start", form.start);
  data.set("end", form.end);
  data.set("status", form.status);
  return data;
}

function statusTone(status: string) {
  if (status === "cancelled" || status === "noshow" || status === "entered-in-error") {
    return "text-term-danger";
  }
  if (status === "fulfilled" || status === "arrived" || status === "checked-in") {
    return "bg-term-raised text-term-muted";
  }
  return "border border-term-line";
}

/** Campo de paciente do evento: busca pela mesma rota da janela "Buscar paciente". */
function PatientPicker(props: {
  blur: boolean;
  name: string;
  onPick: (patient: { id: number; name: string }) => void;
  patientId: number | null;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState(props.name);
  const [results, setResults] = useState<PatientSearchRow[]>([]);
  const [open, setOpen] = useState(false);
  const typed = useRef(false);

  // O texto acompanha o paciente escolhido (outro evento selecionado, ou "novo evento").
  useEffect(() => {
    typed.current = false;
    setQuery(props.name);
    setOpen(false);
  }, [props.name, props.patientId]);

  useEffect(() => {
    if (!typed.current) {
      return;
    }

    let cancelled = false;
    const timeout = window.setTimeout(async () => {
      const result = await fetchJson<{ patients: PatientSearchRow[] }>(`/patients/search?q=${encodeURIComponent(query)}`);
      if (!cancelled && result.ok) {
        setResults(result.data.patients.slice(0, 6));
        setOpen(true);
      }
    }, 200);

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [query]);

  return (
    <div className="relative">
      <span className="pointer-events-none absolute inset-y-0 left-2 flex items-center text-term-muted">
        <Icon className="size-5" name="search" />
      </span>
      <input
        aria-label={t("agenda.patient")}
        autoComplete="off"
        className={cn("h-10 w-full pl-8", props.blur && props.patientId ? "privacy-blur" : undefined)}
        onChange={(event) => {
          typed.current = true;
          setQuery(event.currentTarget.value);
        }}
        placeholder={t("agenda.patientPlaceholder")}
        value={query}
      />
      {open && results.length ? (
        <ul className="absolute inset-x-0 top-full z-10 mt-1 overflow-hidden rounded border border-term-line bg-term-panel shadow-2xl shadow-black/40" role="listbox">
          {results.map((patient) => (
            <li key={patient.id} role="option" aria-selected={patient.id === props.patientId}>
              <button
                className="flex w-full items-center gap-2 px-2 py-2 text-left hover:bg-term-raised"
                onClick={() => {
                  typed.current = false;
                  setOpen(false);
                  props.onPick({ id: patient.id, name: patient.name });
                }}
                type="button"
              >
                <span className="grid size-8 shrink-0 place-items-center rounded-full border border-term-line font-mono text-xs">{patient.initials}</span>
                <span className={cn("min-w-0 flex-1 truncate", props.blur && "privacy-blur")}>{patient.name}</span>
                <span className="font-mono text-xs text-term-muted">{patient.age}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * Janela "Agenda": o dia ou a semana, e o evento selecionado para editar ao lado. O botão
 * Atender abre o prontuário pelo mesmo caminho da busca, então respeita a trava de rascunho.
 * Salvar ou excluir um evento nunca toca o rascunho clínico.
 */
export function AgendaWindowContent(props: { blur: boolean; today: string }) {
  const { t } = useTranslation();
  const { openPatient } = useDraftGuard();
  const { showToast } = useToast();
  const mounted = useRef(true);

  const [date, setDate] = useState(props.today);
  const [view, setView] = useState<AgendaView>("day");
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [selected, setSelected] = useState<number | "new" | null>(null);
  const [form, setForm] = useState<Form>(() => blankForm(props.today));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const fetchAgenda = useCallback(async (nextDate: string, nextView: AgendaView) => {
    const result = await fetchJson<AgendaData>(`/agenda/events?date=${nextDate}&view=${nextView}`);
    if (!mounted.current) {
      return null;
    }

    if (!result.ok || !result.data?.days) {
      setLoad({ status: "error" });
      return null;
    }

    setLoad({ data: result.data, status: "ready" });
    return result.data;
  }, []);

  useEffect(() => {
    setLoad((current) => (current.status === "ready" ? current : { status: "loading" }));
    void fetchAgenda(date, view);
  }, [date, fetchAgenda, view]);

  const items = load.status === "ready" ? load.data.days.flatMap((day) => day.items) : [];
  const dayItems = load.status === "ready" ? (load.data.days.find((day) => day.date === date)?.items ?? []) : [];

  function select(item: AgendaItem) {
    setSelected(item.id);
    setForm(formFromItem(item));
    setError(null);
    setConfirmDelete(false);
  }

  function startNew() {
    setView("day");
    setSelected("new");
    setForm(blankForm(date));
    setError(null);
    setConfirmDelete(false);
  }

  function clearSelection() {
    setSelected(null);
    setError(null);
    setConfirmDelete(false);
  }

  function messageFor(code: string | undefined) {
    return t(`agenda.error.${code && ["date", "failed", "linked", "not-found", "order", "patient", "status", "time"].includes(code) ? code : "failed"}`);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) {
      return;
    }

    const data = toFormData(form, "save");
    const parsed = parseEventForm(data);
    if (!parsed.ok) {
      setError(messageFor((parsed as { error: AgendaEventError }).error));
      return;
    }

    setSaving(true);
    setError(null);
    const result = await fetchJson<{ error?: string; id?: number; ok?: boolean }>("/agenda/events", { body: data, method: "POST" });
    if (!mounted.current) {
      return;
    }
    setSaving(false);

    if (result.ok && result.data.ok) {
      showToast({ message: t("agenda.saved"), tone: "info" });
      const savedId = result.data.id ?? null;
      const nextDate = form.date;
      setDate(nextDate);
      const refreshed = await fetchAgenda(nextDate, view === "week" ? "week" : "day");
      const saved = refreshed?.days.flatMap((day) => day.items).find((item) => item.id === savedId);
      if (saved) {
        select(saved);
      }
      return;
    }

    setError(messageFor(result.data?.error));
  }

  async function remove() {
    if (!form.appointmentId || saving) {
      return;
    }

    setSaving(true);
    setError(null);
    const body = new FormData();
    body.set("intent", "delete");
    body.set("appointmentId", String(form.appointmentId));
    const result = await fetchJson<{ error?: string; ok?: boolean }>("/agenda/events", { body, method: "POST" });
    if (!mounted.current) {
      return;
    }
    setSaving(false);
    setConfirmDelete(false);

    if (result.ok && result.data.ok) {
      showToast({ message: t("agenda.deleted"), tone: "info" });
      clearSelection();
      void fetchAgenda(date, view);
      return;
    }

    setError(messageFor(result.data?.error));
  }

  const step = view === "week" ? 7 : 1;
  const toolbarButton = "grid size-8 place-items-center rounded border border-term-line hover:border-term-accent";

  return (
    <div className="flex min-h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-term-line p-2">
        <button aria-label={t("agenda.previous")} className={toolbarButton} onClick={() => setDate(shiftDate(date, -step))} title={t("agenda.previous")} type="button">
          <Icon className="size-5" name="chev-l" />
        </button>
        <button className="h-8 rounded border border-term-line px-4 hover:border-term-accent" onClick={() => setDate(props.today)} type="button">
          {t("agenda.today")}
        </button>
        <button aria-label={t("agenda.next")} className={toolbarButton} onClick={() => setDate(shiftDate(date, step))} title={t("agenda.next")} type="button">
          <Icon className="size-5" name="chev-r" />
        </button>
        <h3 className="ml-2 text-xl font-medium">{formatLongDate(date)}</h3>
        <div className="ml-auto flex overflow-hidden rounded border border-term-line" role="group" aria-label={t("agenda.viewLabel")}>
          {(["day", "week"] as const).map((option) => (
            <button
              aria-pressed={view === option}
              className={cn("h-8 px-4", view === option ? "bg-term-accent font-medium text-term-accent-ink" : "hover:bg-term-raised")}
              key={option}
              onClick={() => {
                setView(option);
                clearSelection();
              }}
              type="button"
            >
              {t(option === "day" ? "agenda.viewDay" : "agenda.viewWeek")}
            </button>
          ))}
        </div>
        <button className="flex h-8 items-center gap-2 rounded border border-term-line px-4 hover:border-term-accent" onClick={startNew} type="button">
          <Icon className="size-4" name="plus" />
          {t("agenda.newEvent")}
        </button>
      </div>

      {load.status === "loading" ? (
        <p className="p-6 text-term-muted" role="status">
          {t("agenda.loading")}
        </p>
      ) : null}

      {load.status === "error" ? (
        <div className="space-y-4 p-6" role="alert">
          <p className="text-term-warn">{t("agenda.loadError")}</p>
          <button
            className="h-10 rounded border border-term-line px-4 hover:border-term-accent"
            onClick={() => {
              setLoad({ status: "loading" });
              void fetchAgenda(date, view);
            }}
            type="button"
          >
            {t("agenda.retry")}
          </button>
        </div>
      ) : null}

      {load.status === "ready" && view === "week" ? (
        <div className="grid grid-cols-7 gap-px bg-term-line max-md:grid-cols-1">
          {load.data.days.map((day) => (
            <div className="min-h-32 bg-term-panel p-2" key={day.date}>
              <button
                className={cn("font-mono text-xs hover:underline", day.date === props.today ? "text-term-accent" : "text-term-muted")}
                onClick={() => {
                  setView("day");
                  setDate(day.date);
                  clearSelection();
                }}
                type="button"
              >
                {formatLongDate(day.date).split(",")[0].slice(0, 3)} {Number(day.date.slice(8))}
              </button>
              {day.items.map((item) => (
                <button
                  className={cn("mt-1 block w-full truncate rounded bg-term-raised px-1 text-left text-xs hover:brightness-125", props.blur && "privacy-blur")}
                  key={item.id}
                  onClick={() => {
                    setView("day");
                    setDate(day.date);
                    select(item);
                  }}
                  type="button"
                >
                  <span className="font-mono text-term-muted">{item.start}</span> {item.patientName}
                </button>
              ))}
            </div>
          ))}
        </div>
      ) : null}

      {load.status === "ready" && view === "day" ? (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_392px] max-md:grid-cols-1">
          <div className="flex flex-col border-r border-term-line max-md:border-r-0">
            {dayItems.length ? (
              <ul aria-label={t("agenda.list")} className="divide-y divide-term-line px-2" role="listbox">
                {dayItems.map((item) => {
                  const active = selected === item.id;
                  return (
                    <li
                      aria-selected={active}
                      className={cn("flex cursor-pointer items-center gap-2 px-2 py-2", active ? "bg-term-raised shadow-[inset_4px_0_0_var(--accent)]" : "hover:bg-term-raised/60")}
                      key={item.id}
                      onClick={() => select(item)}
                      role="option"
                      tabIndex={0}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          select(item);
                        }
                      }}
                    >
                      <span className={cn("w-16 font-mono text-base", active ? "text-term-accent" : "text-term-muted")}>{item.start}</span>
                      <span className="h-8 w-px bg-term-line" />
                      <span className="min-w-0 flex-1">
                        <span className={cn("block truncate text-lg font-medium", props.blur && "privacy-blur")}>{item.patientName}</span>
                        <span className="block truncate text-sm text-term-muted">
                          {item.type} · {t("agenda.minutes", { count: item.minutes })}
                          {item.reminder !== "pending" ? ` · ${t(`agenda.reminder.${item.reminder}`, { defaultValue: item.reminder })}` : ""}
                        </span>
                      </span>
                      {active ? (
                        <button
                          className="flex h-8 items-center gap-1 rounded bg-term-accent px-2 text-sm font-medium text-term-accent-ink hover:brightness-110"
                          onClick={(event) => {
                            event.stopPropagation();
                            openPatient({ appointmentId: item.id, patientId: item.patientId });
                          }}
                          title={t("agenda.attendTitle")}
                          type="button"
                        >
                          {t("agenda.attend")}
                          <Icon className="size-4" name="arrow-right" />
                        </button>
                      ) : null}
                      <span className={cn("rounded px-2 text-sm", statusTone(item.status))}>{t(`agenda.status.${item.status}`, { defaultValue: item.status })}</span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="p-6 text-term-muted">{t("agenda.empty")}</p>
            )}
            <div className="mt-auto flex border-t border-term-line px-4 py-2 text-sm text-term-muted">
              <span>{t(load.data.total === 1 ? "agenda.countOne" : "agenda.countMany", { count: load.data.total })}</span>
              <span className="ml-auto">{t("agenda.timezone", { zone: load.data.timeZone })}</span>
            </div>
          </div>

          <form className="p-4" noValidate onSubmit={save}>
            {selected === null ? (
              <p className="text-term-muted">{t("agenda.pickOne")}</p>
            ) : (
              <>
                <div className="flex items-center">
                  <h4 className="text-xl font-medium">{t(selected === "new" ? "agenda.newEventTitle" : "agenda.editEvent")}</h4>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2">
                  <div className="col-span-2">
                    <span className="field-label">{t("agenda.patient")}</span>
                    <PatientPicker
                      blur={props.blur}
                      name={form.patientName}
                      onPick={(patient) => setForm((current) => ({ ...current, patientId: patient.id, patientName: patient.name }))}
                      patientId={form.patientId}
                    />
                  </div>
                  <label className="col-span-2 block">
                    <span className="field-label">{t("agenda.date")}</span>
                    <input onChange={(event) => setForm({ ...form, date: event.currentTarget.value })} type="date" value={form.date} />
                  </label>
                  <label className="block">
                    <span className="field-label">{t("agenda.start")}</span>
                    <input onChange={(event) => setForm({ ...form, start: event.currentTarget.value })} type="time" value={form.start} />
                  </label>
                  <label className="block">
                    <span className="field-label">{t("agenda.end")}</span>
                    <input onChange={(event) => setForm({ ...form, end: event.currentTarget.value })} type="time" value={form.end} />
                  </label>
                  <label className="col-span-2 block">
                    <span className="field-label">{t("agenda.statusLabel")}</span>
                    <select onChange={(event) => setForm({ ...form, status: event.currentTarget.value })} value={form.status}>
                      {APPOINTMENT_STATUSES.map((status) => (
                        <option key={status} value={status}>
                          {t(`agenda.status.${status}`)}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {error ? (
                  <p className="mt-4 rounded border border-term-danger/40 px-4 py-2 text-sm text-term-danger" role="alert">
                    {error}
                  </p>
                ) : null}

                {confirmDelete ? (
                  <div className="mt-4 space-y-2 rounded border border-term-warn/40 p-4" role="alertdialog" aria-label={t("agenda.deleteTitle")}>
                    <p className="font-medium text-term-warn">{t("agenda.deleteTitle")}</p>
                    <p className="text-sm text-term-muted">{t("agenda.deleteBody")}</p>
                    <div className="flex justify-end gap-2">
                      <button className="h-8 rounded border border-term-line px-4 hover:border-term-accent" onClick={() => setConfirmDelete(false)} type="button">
                        {t("agenda.keep")}
                      </button>
                      <button className="h-8 rounded border border-term-danger/60 px-4 text-term-danger hover:bg-term-raised" disabled={saving} onClick={() => void remove()} type="button">
                        {t("agenda.delete")}
                      </button>
                    </div>
                  </div>
                ) : null}

                <div className="sticky bottom-0 -mx-4 -mb-4 mt-4 flex items-center gap-2 border-t border-term-line bg-term-panel p-4">
                  {selected !== "new" ? (
                    <button className="whitespace-nowrap text-sm text-term-accent underline underline-offset-4" onClick={() => setConfirmDelete(true)} type="button">
                      {t("agenda.delete")}
                    </button>
                  ) : null}
                  <button className="ml-auto h-8 whitespace-nowrap rounded border border-term-line px-4 hover:border-term-accent" onClick={clearSelection} type="button">
                    {t("agenda.cancel")}
                  </button>
                  <button className="h-8 whitespace-nowrap rounded bg-term-accent px-4 font-medium text-term-accent-ink hover:brightness-110 disabled:opacity-50" disabled={saving} type="submit">
                    {saving ? t("agenda.saving") : t("agenda.save")}
                  </button>
                </div>
              </>
            )}
          </form>
        </div>
      ) : null}

      {load.status === "ready" && view === "week" ? (
        <div className="flex border-t border-term-line px-4 py-2 text-sm text-term-muted">
          <span>{t(items.length === 1 ? "agenda.countOne" : "agenda.countMany", { count: items.length })}</span>
          <span className="ml-auto">{t("agenda.timezone", { zone: load.data.timeZone })}</span>
        </div>
      ) : null}
    </div>
  );
}
