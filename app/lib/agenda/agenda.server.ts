import type { Prisma } from "@prisma/client";

import { writeAuditLog } from "~/lib/audit.server";
import { saveAppointment } from "~/lib/appointments.server";
import { weekDays } from "~/lib/agenda/agenda-date";
import type { AgendaEventValue } from "~/lib/agenda/agenda-event";
import { avatarInitials } from "~/lib/patient-search-view";
import { prisma } from "~/lib/prisma.server";
import { getDayRangeForTimeZone, parseDateTimeInput, toDateTimeLocalValue } from "~/lib/utils";

export type AgendaView = "day" | "week";

export type AgendaItem = {
  /** Dia do consultório (`AAAA-MM-DD`). */
  date: string;
  /** Horários do consultório (`HH:mm`). */
  end: string;
  id: number;
  initials: string;
  minutes: number;
  patientId: number;
  patientName: string;
  /** O que o paciente respondeu ao lembrete: pending | confirmed | declined | no_response. */
  reminder: string;
  start: string;
  status: string;
  type: string;
};

export type AgendaDay = { date: string; items: AgendaItem[] };

/**
 * A agenda do dia, ou da semana (segunda a domingo) que contém o dia. Os horários saem no fuso do
 * consultório e cada evento fica no dia em que começa naquele fuso, não no dia em UTC.
 */
export async function listAgenda(options: {
  date: string;
  timeZone: string;
  view: AgendaView;
}): Promise<{ days: AgendaDay[]; total: number }> {
  const dates = options.view === "week" ? weekDays(options.date) : [options.date];
  const first = getDayRangeForTimeZone(dates[0], options.timeZone);
  const last = getDayRangeForTimeZone(dates[dates.length - 1], options.timeZone);

  const rows = await prisma.appointment.findMany({
    include: { patient: { select: { id: true, name: true } } },
    orderBy: [{ start: "asc" }, { id: "asc" }],
    where: { start: { gte: first.start, lte: last.end } },
  });

  const days = dates.map((date) => ({ date, items: [] as AgendaItem[] }));
  for (const row of rows) {
    const start = toDateTimeLocalValue(row.start, options.timeZone);
    const end = toDateTimeLocalValue(row.end, options.timeZone);
    const day = days.find((candidate) => candidate.date === start.slice(0, 10));
    if (!day) {
      continue;
    }

    day.items.push({
      date: start.slice(0, 10),
      end: end.slice(11, 16),
      id: row.id,
      initials: avatarInitials(row.patient.name),
      minutes: Math.round((row.end.getTime() - row.start.getTime()) / 60_000),
      patientId: row.patient.id,
      patientName: row.patient.name,
      reminder: row.confirmationStatus,
      start: start.slice(11, 16),
      status: row.status,
      type: row.appointmentType,
    });
  }

  return { days, total: days.reduce((sum, day) => sum + day.items.length, 0) };
}

export type SaveAgendaResult = { id: number; ok: true } | { error: "failed" | "not-found" | "patient"; ok: false };

/** Cria ou atualiza o evento, com o dia e os horários no fuso do consultório. */
export async function saveAgendaEvent(
  value: AgendaEventValue,
  timeZone: string,
  actorUserId: number,
): Promise<SaveAgendaResult> {
  try {
    const appointment = await saveAppointment(
      {
        appointmentType: value.appointmentType,
        end: parseDateTimeInput(`${value.date}T${value.end}`, timeZone),
        patientId: value.patientId,
        start: parseDateTimeInput(`${value.date}T${value.start}`, timeZone),
        status: value.status,
      },
      actorUserId,
      value.appointmentId ?? undefined,
      { resetConfirmationOnReschedule: true },
    );
    return { id: appointment.id, ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message === "Appointment not found.") {
      return { error: "not-found", ok: false };
    }
    if (message === "Patient not found." || message === "Appointment patient must reference an active patient.") {
      return { error: "patient", ok: false };
    }
    console.error("Could not save the agenda event", error);
    return { error: "failed", ok: false };
  }
}

export type DeleteAgendaResult = { ok: true } | { error: "failed" | "linked" | "not-found"; ok: false };

/**
 * Exclui um evento sem vínculo clínico. Com atendimento salvo, rascunho ou anexo apontando para ele,
 * recusa (`linked`): o caminho é marcá-lo como cancelado, que mantém o histórico. A API FHIR
 * continua sem exclusão; esta é a única, e fica na auditoria.
 */
export async function deleteAgendaEvent(appointmentId: number, actorUserId: number): Promise<DeleteAgendaResult> {
  try {
    return await prisma.$transaction(async (tx) => {
      const appointment = await tx.appointment.findUnique({ where: { id: appointmentId } });
      if (!appointment) {
        return { error: "not-found", ok: false } as const;
      }

      const [notes, drafts, attachments] = await Promise.all([
        tx.compositionVersion.count({ where: { appointmentId } }),
        tx.encounterDraft.count({ where: { appointmentId } }),
        tx.clinicalAttachment.count({ where: { appointmentId } }),
      ]);
      if (notes + drafts + attachments > 0) {
        return { error: "linked", ok: false } as const;
      }

      await tx.appointment.delete({ where: { id: appointmentId } });
      await writeAuditLog(tx, {
        action: "appointment.deleted",
        category: "appointment",
        entityId: String(appointmentId),
        entityType: "Appointment",
        metadata: {
          appointmentType: appointment.appointmentType,
          end: appointment.end.toISOString(),
          patientId: appointment.patientId,
          start: appointment.start.toISOString(),
          status: appointment.status,
        } satisfies Prisma.JsonObject,
        userId: actorUserId,
      });

      return { ok: true } as const;
    });
  } catch (error) {
    console.error("Could not delete the agenda event", error);
    return { error: "failed", ok: false };
  }
}
