import assert from "node:assert/strict";
import test from "node:test";

/**
 * Integration test against a REAL PostgreSQL: the agenda window's listing, saving and deleting. It
 * only runs with INTEGRATION_DATABASE_URL (localhost only) and removes the rows it creates.
 */
const url = process.env.INTEGRATION_DATABASE_URL;
const skip = url ? false : "INTEGRATION_DATABASE_URL is not set";

if (url) {
  assert.match(new URL(url).hostname, /^(localhost|127\.0\.0\.1)$/, "integration tests only run against localhost");
  process.env.DATABASE_URL = url;
  process.env.API_DRY_RUN = "false";
}

const TZ = "America/Bahia"; // UTC-3, no daylight saving

test("the agenda window lists a day and a week, saves, reschedules and deletes events", { skip }, async () => {
  const { prisma } = await import("~/lib/prisma.server");
  const agenda = await import("~/lib/agenda/agenda.server");
  const { createSoapComposition } = await import("~/lib/ehr/compositions.server");
  const word = `Zag${process.pid}`;
  const created = { patients: [] as number[] };

  const user = await prisma.authUser.create({ data: { crm: `AG${process.pid}`, crmUf: "NA", fullName: `Dr ${word}` } });
  const make = async (name: string, active = true) => {
    const row = await prisma.patient.create({ data: { active, birthDate: new Date("1984-03-09"), gender: "female", name } });
    created.patients.push(row.id);
    return row.id;
  };
  const event = (patientId: number, date: string, start: string, end: string, extra: Partial<{ appointmentId: number | null; status: string; type: string }> = {}) => ({
    appointmentId: extra.appointmentId ?? null,
    appointmentType: extra.type ?? "Consulta",
    date,
    end,
    patientId,
    start,
    status: (extra.status ?? "booked") as "booked",
  });
  const save = async (value: ReturnType<typeof event>) => {
    const result = await agenda.saveAgendaEvent(value, TZ, user.id);
    return result;
  };
  const mine = <T extends { patientId: number }>(items: T[]) => items.filter((item) => created.patients.includes(item.patientId));

  try {
    const marina = await make(`Marina ${word} Alves`);
    const joao = await make(`João ${word} da Silva`);
    const inactive = await make(`Inativa ${word}`, false);

    // saving: local time becomes the right instant (UTC-3), and the row is listed back in local time
    const first = await save(event(marina, "2026-12-01", "09:00", "09:30"));
    assert.ok(first.ok);
    const stored = await prisma.appointment.findUnique({ where: { id: first.id } });
    assert.equal(stored?.start.toISOString(), "2026-12-01T12:00:00.000Z");
    assert.equal(stored?.confirmationStatus, "pending");

    await save(event(joao, "2026-12-01", "08:00", "08:45"));
    await save(event(marina, "2026-12-03", "14:00", "15:00", { status: "arrived", type: "Retorno" }));
    await save(event(joao, "2026-12-08", "10:00", "10:30")); // the next week

    const day = await agenda.listAgenda({ date: "2026-12-01", timeZone: TZ, view: "day" });
    assert.equal(day.days.length, 1);
    assert.equal(day.days[0].date, "2026-12-01");
    const items = mine(day.days[0].items);
    assert.deepEqual(items.map((item) => item.start), ["08:00", "09:00"], "ordered by time");
    const marinaItem = items.find((item) => item.patientId === marina)!;
    assert.deepEqual(
      { date: marinaItem.date, end: marinaItem.end, initials: marinaItem.initials, minutes: marinaItem.minutes, name: marinaItem.patientName, reminder: marinaItem.reminder, status: marinaItem.status, type: marinaItem.type },
      { date: "2026-12-01", end: "09:30", initials: "MA", minutes: 30, name: `Marina ${word} Alves`, reminder: "pending", status: "booked", type: "Consulta" },
    );
    assert.equal(day.total, day.days[0].items.length);

    // the week is Monday to Sunday, one entry per day, and leaves the next week out
    const week = await agenda.listAgenda({ date: "2026-12-03", timeZone: TZ, view: "week" });
    assert.deepEqual(week.days.map((entry) => entry.date), ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"]);
    assert.equal(mine(week.days[1].items).length, 2);
    assert.equal(mine(week.days[3].items).length, 1);
    assert.deepEqual(
      mine(week.days[3].items).map((item) => ({ end: item.end, minutes: item.minutes, start: item.start, status: item.status, type: item.type })),
      [{ end: "15:00", minutes: 60, start: "14:00", status: "arrived", type: "Retorno" }],
    );
    assert.equal(mine(week.days.flatMap((entry) => entry.items)).length, 3, "the event of the next week is not in this one");
    assert.equal(week.total, week.days.reduce((sum, entry) => sum + entry.items.length, 0));

    // an event at 23:30 local belongs to its local day, not to the UTC one
    const late = await save(event(joao, "2026-12-02", "23:30", "23:59"));
    assert.ok(late.ok);
    const dayTwo = await agenda.listAgenda({ date: "2026-12-02", timeZone: TZ, view: "day" });
    assert.ok(mine(dayTwo.days[0].items).some((item) => item.start === "23:30"));
    assert.ok(!mine((await agenda.listAgenda({ date: "2026-12-03", timeZone: TZ, view: "day" })).days[0].items).some((item) => item.start === "23:30"));

    // refused: an inactive patient, or a patient that does not exist
    assert.deepEqual(await agenda.saveAgendaEvent(event(inactive, "2026-12-01", "10:00", "10:30"), TZ, user.id), { error: "patient", ok: false });
    assert.deepEqual(await agenda.saveAgendaEvent(event(2_000_000_000, "2026-12-01", "10:00", "10:30"), TZ, user.id), { error: "patient", ok: false });
    assert.deepEqual(await agenda.saveAgendaEvent(event(marina, "2026-12-01", "10:00", "10:30", { appointmentId: 2_000_000_000 }), TZ, user.id), { error: "not-found", ok: false });

    // the audit log has ids and times only, never the patient's name
    const audit = await prisma.auditLog.findFirst({ where: { action: "appointment.created", entityId: String(first.id) } });
    assert.equal(audit?.userId, user.id);
    assert.ok(!JSON.stringify(audit?.metadata).includes(word));
    assert.deepEqual(Object.keys(audit?.metadata as object).sort(), ["appointmentType", "end", "patientId", "start", "status"]);

    // the reminder answer is listed as it is
    await prisma.appointment.update({ where: { id: first.id }, data: { confirmationStatus: "declined" } });
    const afterAnswer = mine((await agenda.listAgenda({ date: "2026-12-01", timeZone: TZ, view: "day" })).days[0].items);
    assert.equal(afterAnswer.find((item) => item.patientId === marina)?.reminder, "declined");
    await prisma.appointment.update({ where: { id: first.id }, data: { confirmationStatus: "pending" } });

    // changing only the status keeps the patient's answer to the reminder; moving the time resets it
    await prisma.appointment.update({ where: { id: first.id }, data: { confirmationAt: new Date(), confirmationStatus: "confirmed" } });
    assert.ok((await save(event(marina, "2026-12-01", "09:00", "09:30", { appointmentId: first.id, status: "arrived" }))).ok);
    assert.equal((await prisma.appointment.findUnique({ where: { id: first.id } }))?.confirmationStatus, "confirmed");
    assert.equal((await prisma.appointment.findUnique({ where: { id: first.id } }))?.status, "arrived");

    assert.ok((await save(event(marina, "2026-12-01", "09:15", "09:45", { appointmentId: first.id }))).ok);
    const moved = await prisma.appointment.findUnique({ where: { id: first.id } });
    assert.equal(moved?.confirmationStatus, "pending");
    assert.equal(moved?.confirmationAt, null);
    assert.equal(moved?.start.toISOString(), "2026-12-01T12:15:00.000Z");

    // the FHIR path (no option) never touches the reminder answer, even when it moves the time
    const { saveAppointment } = await import("~/lib/appointments.server");
    await prisma.appointment.update({ where: { id: first.id }, data: { confirmationAt: new Date(), confirmationStatus: "confirmed" } });
    await saveAppointment(
      { appointmentType: "Consulta", end: new Date("2026-12-01T13:30:00Z"), patientId: marina, start: new Date("2026-12-01T13:00:00Z"), status: "booked" },
      user.id,
      first.id,
    );
    assert.equal((await prisma.appointment.findUnique({ where: { id: first.id } }))?.confirmationStatus, "confirmed");
    await prisma.appointment.update({ where: { id: first.id }, data: { confirmationAt: null, confirmationStatus: "pending" } });

    // changing the date to another day moves it out of the first day
    assert.ok((await save(event(marina, "2026-12-04", "09:15", "09:45", { appointmentId: first.id }))).ok);
    assert.ok(!mine((await agenda.listAgenda({ date: "2026-12-01", timeZone: TZ, view: "day" })).days[0].items).some((item) => item.patientId === marina));

    // deleting: an event with nothing attached is removed, and the removal is audited
    const spare = await save(event(joao, "2026-12-05", "11:00", "11:30"));
    assert.ok(spare.ok);
    assert.deepEqual(await agenda.deleteAgendaEvent(spare.id, user.id), { ok: true });
    assert.equal(await prisma.appointment.findUnique({ where: { id: spare.id } }), null);
    const deleted = await prisma.auditLog.findFirst({ where: { action: "appointment.deleted", entityId: String(spare.id) } });
    assert.equal(deleted?.userId, user.id);
    assert.ok(!JSON.stringify(deleted?.metadata).includes(word));
    assert.deepEqual(Object.keys(deleted?.metadata as object).sort(), ["appointmentType", "end", "patientId", "start", "status"]);
    assert.deepEqual(await agenda.deleteAgendaEvent(spare.id, user.id), { error: "not-found", ok: false });

    // ...but an event that has a saved note, a draft or an attachment is kept, with the reason
    const noted = await save(event(marina, "2026-12-05", "08:00", "08:30"));
    assert.ok(noted.ok);
    await createSoapComposition({ appointmentId: noted.id, assessment: "A", authorUserId: user.id, encounteredAt: new Date("2026-12-05T11:00:00Z"), objective: "O", patientId: marina, plan: "P", subjective: "S" });
    assert.deepEqual(await agenda.deleteAgendaEvent(noted.id, user.id), { error: "linked", ok: false });
    assert.ok(await prisma.appointment.findUnique({ where: { id: noted.id } }));

    const drafted = await save(event(marina, "2026-12-05", "09:00", "09:30"));
    assert.ok(drafted.ok);
    const draft = await prisma.encounterDraft.create({
      data: { appointmentId: drafted.id, authorUserId: user.id, draftKey: `k-${word}`, expiresAt: new Date(Date.now() + 3_600_000), patientId: marina },
    });
    assert.deepEqual(await agenda.deleteAgendaEvent(drafted.id, user.id), { error: "linked", ok: false });
    await prisma.encounterDraft.delete({ where: { id: draft.id } });

    const attached = await save(event(marina, "2026-12-05", "10:00", "10:30"));
    assert.ok(attached.ok);
    await prisma.clinicalAttachment.create({
      data: { appointmentId: attached.id, authorUserId: user.id, byteSize: 1, contentType: "text/plain", fileName: "x.txt", patientId: marina, s3Bucket: "b", s3Key: `k-${word}`, sha256: "0".repeat(64) },
    });
    assert.deepEqual(await agenda.deleteAgendaEvent(attached.id, user.id), { error: "linked", ok: false });

    // with nothing attached any more, the same kind of event can be deleted
    await prisma.clinicalAttachment.deleteMany({ where: { appointmentId: attached.id } });
    assert.deepEqual(await agenda.deleteAgendaEvent(attached.id, user.id), { ok: true });
  } finally {
    await prisma.clinicalAttachment.deleteMany({ where: { patientId: { in: created.patients } } });
    await prisma.encounterDraft.deleteMany({ where: { patientId: { in: created.patients } } });
    await prisma.appointment.deleteMany({ where: { patientId: { in: created.patients } } });
    await prisma.auditLog.deleteMany({ where: { userId: user.id } });
    await prisma.compositionVersion.deleteMany({ where: { composerUserId: user.id } });
    await prisma.versionedComposition.deleteMany({ where: { ehr: { patientId: { in: created.patients } } } });
    await prisma.contribution.deleteMany({ where: { committerUserId: user.id } });
    await prisma.ehrRecord.deleteMany({ where: { patientId: { in: created.patients } } });
    await prisma.patient.deleteMany({ where: { id: { in: created.patients } } });
    await prisma.authUser.delete({ where: { id: user.id } });
    await prisma.$disconnect();
  }
});
