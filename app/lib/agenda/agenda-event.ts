import { durationMinutes, isDateValue, isTimeValue } from "./agenda-date";

/** Os estados de consulta (FHIR) que a agenda oferece. */
export const APPOINTMENT_STATUSES = [
  "proposed",
  "pending",
  "booked",
  "arrived",
  "fulfilled",
  "cancelled",
  "noshow",
  "entered-in-error",
  "checked-in",
  "waitlist",
] as const;

export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

/** O modelo exige um tipo; a janela de agenda não o pede (o desenho só tem paciente, data, horários e estado). */
export const DEFAULT_APPOINTMENT_TYPE = "Consulta";

export type AgendaEventValue = {
  appointmentId: number | null;
  appointmentType: string;
  date: string;
  end: string;
  patientId: number;
  start: string;
  status: AppointmentStatus;
};

/** O que está errado, na ordem em que o formulário é lido; quem mostra traduz o código. */
export type AgendaEventError = "date" | "order" | "patient" | "status" | "time";

export type ParsedAgendaEvent = { ok: true; value: AgendaEventValue } | { error: AgendaEventError; ok: false };

function text(data: FormData, key: string) {
  const value = data.get(key);
  return typeof value === "string" ? value : "";
}

function positiveInteger(value: string): number | null {
  return /^\d+$/.test(value) && Number(value) > 0 && Number.isSafeInteger(Number(value)) ? Number(value) : null;
}

/** Lê e valida o formulário do evento (o mesmo código roda no navegador, antes de enviar, e no servidor). */
export function parseEventForm(data: FormData): ParsedAgendaEvent {
  const patientId = positiveInteger(text(data, "patientId"));
  if (patientId === null) {
    return { error: "patient", ok: false };
  }

  const date = text(data, "date");
  if (!isDateValue(date)) {
    return { error: "date", ok: false };
  }

  const start = text(data, "start");
  const end = text(data, "end");
  if (!isTimeValue(start) || !isTimeValue(end)) {
    return { error: "time", ok: false };
  }
  if (!durationMinutes(start, end)) {
    return { error: "order", ok: false };
  }

  const status = text(data, "status");
  if (!(APPOINTMENT_STATUSES as readonly string[]).includes(status)) {
    return { error: "status", ok: false };
  }

  return {
    ok: true,
    value: {
      appointmentId: positiveInteger(text(data, "appointmentId")),
      appointmentType: text(data, "appointmentType").trim() || DEFAULT_APPOINTMENT_TYPE,
      date,
      end,
      patientId,
      start,
      status: status as AppointmentStatus,
    },
  };
}
