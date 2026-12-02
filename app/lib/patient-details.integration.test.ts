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

function form(entries: Array<[string, string]>) {
  const data = new FormData();
  for (const [key, value] of entries) {
    data.append(key, value);
  }
  return data;
}

test("the patient details window loads and saves the registration without touching what it does not edit", { skip }, async () => {
  const { prisma } = await import("~/lib/prisma.server");
  const { loadPatientDetails, savePatientDetails } = await import("~/lib/patient-details.server");
  const created: number[] = [];
  const word = `Zyd${process.pid}`;
  const user = await prisma.authUser.findFirst({ select: { id: true } });
  assert.ok(user, "the test database needs at least one user");

  const make = async (data: { active?: boolean; birthDate?: string; name: string; mergedIntoPatientId?: number }) => {
    const row = await prisma.patient.create({
      data: {
        active: data.active ?? true,
        birthDate: data.birthDate ? new Date(data.birthDate) : null,
        gender: "female",
        mergedIntoPatientId: data.mergedIntoPatientId,
        name: data.name,
      },
    });
    created.push(row.id);
    return row.id;
  };
  const edit = (name: string, extra: Array<[string, string]> = []) =>
    form([["name", name], ["birthDate", "1984-03-09"], ["gender", "female"], ...extra]);

  try {
    const id = await make({ birthDate: "1984-03-09", name: `Marina ${word} Alves` });

    // load: the editable values, plus what the header needs
    const loaded = await loadPatientDetails(id);
    assert.equal(loaded?.patient.name, `Marina ${word} Alves`);
    assert.equal(loaded?.values.birthDate, "1984-03-09");
    assert.equal(loaded?.values.gender, "female");
    assert.equal(loaded?.patient.mergedInto, null);
    assert.equal(await loadPatientDetails(2_000_000_000), null);

    // save: new name, a phone, an identifier and a contact; no redirect, just a result
    const saved = await savePatientDetails(
      edit(`Marina ${word} Almeida`, [
        ["telecomSystem", "phone"], ["telecomValue", "71999990000"],
        ["identifierSystem", `urn:${word}`], ["identifierValue", `ID${word}`],
        ["contactName", "Ana"], ["contactRelationship", "mãe"],
      ]),
      user.id,
      id,
    );
    assert.deepEqual(saved, { ok: true });

    const reloaded = await loadPatientDetails(id);
    assert.equal(reloaded?.patient.name, `Marina ${word} Almeida`);
    assert.deepEqual(reloaded?.values.telecom, [{ left: "phone", right: "71999990000" }]);
    assert.deepEqual(reloaded?.values.identifiers, [{ left: `urn:${word}`, right: `ID${word}` }]);
    assert.deepEqual(reloaded?.values.contacts, [{ name: "Ana", relationship: "mãe" }]);

    // validation: a short name is refused with a message, and nothing changes
    const refused = await savePatientDetails(edit("Al"), user.id, id);
    assert.ok("error" in refused && refused.error.length > 0);
    assert.equal((await loadPatientDetails(id))?.patient.name, `Marina ${word} Almeida`);

    // a patient already inactive stays inactive: the window has no status field and must not reactivate
    const inactive = await make({ active: false, birthDate: "1990-01-01", name: `Inativa ${word} Souza` });
    const kept = await savePatientDetails(
      form([["name", `Inativa ${word} Souza`], ["birthDate", "1990-01-01"], ["gender", "female"]]),
      user.id,
      inactive,
    );
    assert.deepEqual(kept, { ok: true });
    assert.equal((await prisma.patient.findUnique({ where: { id: inactive } }))?.active, false);

    // the same name and birth date as another active patient is refused with a message
    const other = await make({ birthDate: "1975-05-05", name: `Outra ${word} Pessoa` });
    const duplicate = await savePatientDetails(
      form([["name", `Outra ${word} Pessoa`], ["birthDate", "1975-05-05"], ["gender", "female"]]),
      user.id,
      id,
    );
    assert.ok("error" in duplicate && duplicate.error.includes("already exists"));

    // a merged patient cannot be edited here, and says so
    const merged = await make({ active: false, birthDate: "1960-06-06", mergedIntoPatientId: other, name: `Unida ${word} Silva` });
    const mergedLoad = await loadPatientDetails(merged);
    assert.equal(mergedLoad?.patient.mergedInto?.id, other);
    const mergedSave = await savePatientDetails(
      form([["name", `Unida ${word} Silva`], ["birthDate", "1960-06-06"], ["gender", "female"]]),
      user.id,
      merged,
    );
    assert.ok("error" in mergedSave && mergedSave.error.includes("merged"));
  } finally {
    await prisma.contact.deleteMany({ where: { patientId: { in: created } } });
    await prisma.contactPoint.deleteMany({ where: { patientId: { in: created } } });
    await prisma.identifier.deleteMany({ where: { patientId: { in: created } } });
    await prisma.patient.updateMany({ where: { id: { in: created } }, data: { mergedIntoPatientId: null } });
    await prisma.patient.deleteMany({ where: { id: { in: created } } });
    await prisma.$disconnect();
  }
});
