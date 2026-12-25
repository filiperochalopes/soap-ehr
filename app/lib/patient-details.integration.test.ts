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
  const user = await prisma.authUser.create({ data: { crm: word, crmUf: "NA", fullName: "Synthetic" } }); // its own: other suites delete theirs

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

    // without a status field the situation is left as it is: an inactive patient stays inactive
    const inactive = await make({ active: false, birthDate: "1990-01-01", name: `Inativa ${word} Souza` });
    const inactiveForm = (extra: Array<[string, string]> = []) =>
      form([["name", `Inativa ${word} Souza`], ["birthDate", "1990-01-01"], ["gender", "female"], ...extra]);
    assert.deepEqual(await savePatientDetails(inactiveForm(), user.id, inactive), { ok: true });
    assert.equal((await prisma.patient.findUnique({ where: { id: inactive } }))?.active, false);

    // with the status field the physician can reactivate, and inactivate again
    assert.deepEqual(await savePatientDetails(inactiveForm([["active", "true"]]), user.id, inactive), { ok: true });
    assert.equal((await prisma.patient.findUnique({ where: { id: inactive } }))?.active, true);
    assert.deepEqual(await savePatientDetails(inactiveForm([["active", "false"]]), user.id, inactive), { ok: true });
    assert.equal((await prisma.patient.findUnique({ where: { id: inactive } }))?.active, false);
    assert.equal((await loadPatientDetails(inactive))?.patient.active, false);

    // the same name and birth date as another active patient is refused with a message
    const other = await make({ birthDate: "1975-05-05", name: `Outra ${word} Pessoa` });
    const duplicate = await savePatientDetails(
      form([["name", `Outra ${word} Pessoa`], ["birthDate", "1975-05-05"], ["gender", "female"]]),
      user.id,
      id,
    );
    assert.ok("error" in duplicate && duplicate.error.includes("Já existe um paciente ativo"));

    // a merged patient cannot be edited here, and says so
    const merged = await make({ active: false, birthDate: "1960-06-06", mergedIntoPatientId: other, name: `Unida ${word} Silva` });
    const mergedLoad = await loadPatientDetails(merged);
    assert.equal(mergedLoad?.patient.mergedInto?.id, other);
    const mergedSave = await savePatientDetails(
      form([["name", `Unida ${word} Silva`], ["birthDate", "1960-06-06"], ["gender", "female"]]),
      user.id,
      merged,
    );
    assert.ok("error" in mergedSave && mergedSave.error.includes("mesclado"));
  } finally {
    await prisma.contact.deleteMany({ where: { patientId: { in: created } } });
    await prisma.contactPoint.deleteMany({ where: { patientId: { in: created } } });
    await prisma.identifier.deleteMany({ where: { patientId: { in: created } } });
    await prisma.patient.updateMany({ where: { id: { in: created } }, data: { mergedIntoPatientId: null } });
    await prisma.patient.deleteMany({ where: { id: { in: created } } });
    await prisma.$disconnect();
  }
});

test("the patient details window creates a patient and merges two records without leaving the chart", { skip }, async () => {
  const { prisma } = await import("~/lib/prisma.server");
  const { createPatientDetails, loadPatientDetails, mergePatientDetails } = await import("~/lib/patient-details.server");
  const word = `Zye${process.pid}`;
  const user = await prisma.authUser.create({ data: { crm: word, crmUf: "NA", fullName: "Synthetic" } }); // its own: other suites delete theirs
  const created: number[] = [];
  const person = (name: string, birthDate = "1984-03-09") => form([["name", name], ["birthDate", birthDate], ["gender", "female"]]);

  try {
    // create: a result with the new id, an active patient, no redirect
    const first = await createPatientDetails(
      form([["name", `Nova ${word} Pessoa`], ["birthDate", "1984-03-09"], ["gender", "female"], ["telecomSystem", "phone"], ["telecomValue", "71999990000"]]),
      user.id,
    );
    assert.ok("ok" in first && first.patientId > 0);
    created.push((first as { patientId: number }).patientId);
    const firstId = created[0];
    const row = await prisma.patient.findUnique({ where: { id: firstId }, include: { telecom: true } });
    assert.equal(row?.active, true);
    assert.equal(row?.name, `Nova ${word} Pessoa`);
    assert.equal(row?.telecom.length, 1);

    // create: a refusal says why in Portuguese and creates nothing
    const mine = () => prisma.patient.count({ where: { name: { contains: word } } });
    assert.equal(await mine(), 1);
    const shortName = await createPatientDetails(person("Al"), user.id);
    assert.ok("error" in shortName && shortName.error.includes("nome completo"));
    const duplicate = await createPatientDetails(person(`Nova ${word} Pessoa`), user.id);
    assert.ok("error" in duplicate && duplicate.error.includes("Já existe um paciente ativo"));
    assert.equal(await mine(), 1, "a refusal creates nothing");

    // create: a status field in the form cannot create an inactive patient
    const sneaky = await createPatientDetails(
      form([["name", `Oculta ${word} Pessoa`], ["birthDate", "1970-01-01"], ["gender", "female"], ["active", "false"]]),
      user.id,
    );
    assert.ok("ok" in sneaky);
    created.push((sneaky as { patientId: number }).patientId);
    assert.equal((await prisma.patient.findUnique({ where: { id: created[1] } }))?.active, true);

    // merge: the duplicate goes inactive, points at the survivor, and the survivor lists it
    const duplicateRow = await createPatientDetails(person(`Duplicada ${word} Pessoa`, "1990-02-02"), user.id);
    assert.ok("ok" in duplicateRow);
    const sourceId = (duplicateRow as { patientId: number }).patientId;
    created.push(sourceId);

    assert.ok("error" in (await mergePatientDetails(form([]), user.id, sourceId)));
    for (const invalid of ["abc", "0", "-5", "1.5", ""]) {
      assert.deepEqual(await mergePatientDetails(form([["targetPatientId", invalid]]), user.id, sourceId), { error: "Escolha o paciente de destino." }, invalid);
    }
    assert.deepEqual(await mergePatientDetails(form([["targetPatientId", String(sourceId)]]), user.id, sourceId), {
      error: "Escolha outro paciente como destino da mesclagem.",
    });
    assert.deepEqual(await mergePatientDetails(form([["targetPatientId", "2000000000"]]), user.id, sourceId), { error: "Paciente não encontrado." });
    assert.equal((await prisma.patient.findUnique({ where: { id: sourceId } }))?.active, true, "a refusal merges nothing");

    assert.deepEqual(await mergePatientDetails(form([["targetPatientId", String(firstId)]]), user.id, sourceId), {
      ok: true,
      targetPatientId: firstId,
    });
    const merged = await loadPatientDetails(sourceId);
    assert.equal(merged?.patient.active, false);
    assert.equal(merged?.patient.mergedInto?.id, firstId);
    const survivor = await loadPatientDetails(firstId);
    assert.deepEqual(survivor?.patient.replaces, [{ id: sourceId, name: `Duplicada ${word} Pessoa` }]);

    // merge: a record already merged, or a target that is no longer active, is refused in Portuguese
    const again = await mergePatientDetails(form([["targetPatientId", String(created[1])]]), user.id, sourceId);
    assert.deepEqual(again, { error: "Este cadastro já foi mesclado em outro." });
    const intoMerged = await mergePatientDetails(form([["targetPatientId", String(sourceId)]]), user.id, created[1]);
    assert.deepEqual(intoMerged, { error: "O cadastro escolhido está inativo ou já foi mesclado em outro." });
  } finally {
    await prisma.patient.updateMany({ where: { id: { in: created } }, data: { mergedIntoPatientId: null } });
    await prisma.contactPoint.deleteMany({ where: { patientId: { in: created } } });
    await prisma.patient.deleteMany({ where: { id: { in: created } } });
    await prisma.$disconnect();
  }
});
