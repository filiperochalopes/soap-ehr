import assert from "node:assert/strict";
import test from "node:test";

/**
 * Integration test against a REAL PostgreSQL, like patients.integration.test.ts: it only runs with
 * INTEGRATION_DATABASE_URL (localhost only) and removes the rows it creates.
 */
const url = process.env.INTEGRATION_DATABASE_URL;
const skip = url ? false : "INTEGRATION_DATABASE_URL is not set";

if (url) {
  assert.match(new URL(url).hostname, /^(localhost|127\.0\.0\.1)$/, "integration tests only run against localhost");
  process.env.DATABASE_URL = url;
  process.env.API_DRY_RUN = "false";
}

const TAG = `it-search-window-${process.pid}`;

test("the patient search window finds by name, identifier and birth date, and masks what it returns", { skip }, async () => {
  const { prisma } = await import("~/lib/prisma.server");
  const { searchPatientRows } = await import("~/lib/patient-search.server");
  const created: number[] = [];
  // Name words are unique to this run, so rows already in the database never interfere.
  const word = `Zyx${process.pid}`;
  const make = async (name: string, birth: string | null, cpf?: string, active = true) => {
    const row = await prisma.patient.create({
      data: {
        active,
        birthDate: birth ? new Date(birth) : null,
        gender: "unknown",
        identifier: cpf ? { create: [{ system: `urn:${TAG}`, value: cpf }] } : undefined,
        name,
      },
    });
    created.push(row.id);
    return row.id;
  };
  const mine = (rows: Array<{ id: number }>) => rows.map((row) => row.id).filter((id) => created.includes(id));
  const options = { now: "2026-12-01T12:00:00Z", timeZone: "America/Bahia" };

  try {
    const marina = await make(`Marina ${word} Alves`, "1984-03-09", "11144477735");
    const marino = await make(`Marino ${word} Souza`, "1990-01-01");
    const inactive = await make(`Marina ${word} Inativa`, "1984-03-09", undefined, false);
    const noBirth = await make(`Sem ${word} Nascimento`, null);

    // by name: the closest first, accents and case folded, inactive never offered
    const byName = await searchPatientRows(`marina ${word.toLowerCase()}`, options);
    assert.equal(mine(byName.patients)[0], marina);
    assert.ok(!mine(byName.patients).includes(inactive));

    // by identifier, typed with or without punctuation
    assert.deepEqual(mine((await searchPatientRows("111.444.777-35", options)).patients), [marina]);
    assert.deepEqual(mine((await searchPatientRows("11144477735", options)).patients), [marina]);

    // by birth date, in both forms
    const byBirth = await searchPatientRows("09/03/1984", options);
    assert.ok(mine(byBirth.patients).includes(marina));
    assert.ok(!mine(byBirth.patients).includes(marino));
    assert.ok(!mine(byBirth.patients).includes(inactive));
    assert.deepEqual(mine((await searchPatientRows("1984-03-09", options)).patients), mine(byBirth.patients));

    // what comes back is the masked row, never the full identifier
    const row = byName.patients.find((candidate) => candidate.id === marina)!;
    assert.equal(row.identifier, "***.444.777-**");
    assert.equal(row.age, "42 anos");
    assert.equal(row.birthDate, "1984-03-09");
    assert.ok(!JSON.stringify(byName).includes("11144477735"));
    assert.equal(byName.patients.find((candidate) => candidate.id === noBirth), undefined);

    // the limit cuts the list, and the total still counts every match
    const limited = await searchPatientRows(word.toLowerCase(), { ...options, limit: 1 });
    assert.equal(limited.patients.length, 1);
    assert.ok(limited.total >= 3);

    // no text: active registry in alphabetical order
    const everyone = await searchPatientRows("", { ...options, limit: 1000 });
    assert.ok(mine(everyone.patients).includes(noBirth));
    assert.ok(!mine(everyone.patients).includes(inactive));
  } finally {
    await prisma.identifier.deleteMany({ where: { patientId: { in: created } } });
    await prisma.patient.deleteMany({ where: { id: { in: created } } });
    await prisma.$disconnect();
  }
});
