import assert from "node:assert/strict";
import test from "node:test";

import { avatarInitials, formatBirthDate, maskIdentifier, parseBirthDateQuery, toSearchRow } from "./patient-search-view";

test("an 11-digit identifier (CPF) shows only the six middle digits", () => {
  assert.equal(maskIdentifier("12345678901"), "***.456.789-**");
  assert.equal(maskIdentifier("123.456.789-01"), "***.456.789-**");
});

test("any other identifier shows only its last four characters", () => {
  assert.equal(maskIdentifier("898001234567890"), "•••••••••••7890");
  assert.equal(maskIdentifier("AB12345"), "•••2345");
});

test("letters among the digits make it an ordinary identifier, not a CPF", () => {
  assert.equal(maskIdentifier("AB12345678901"), "•••••••••8901");
  assert.equal(maskIdentifier("1234567890A"), "•••••••890A");
});

test("an identifier of five characters keeps exactly its last four", () => {
  assert.equal(maskIdentifier("AB123"), "•B123");
  assert.equal(maskIdentifier("12345"), "•2345");
});

test("a short identifier is hidden entirely, so masking never reveals it", () => {
  assert.equal(maskIdentifier("1234"), "••••");
  assert.equal(maskIdentifier("12"), "••");
  assert.equal(maskIdentifier(""), "");
  assert.equal(maskIdentifier("  "), "");
});

test("the mask never contains the digits it hides", () => {
  const masked = maskIdentifier("12345678901");
  for (const hidden of ["123", "01", "12345", "8901"]) {
    assert.ok(!masked.includes(hidden), `${hidden} leaked in ${masked}`);
  }
});

test("avatar initials are the first and the last name word, without accents or connectors", () => {
  assert.equal(avatarInitials("Marina Pires Alves"), "MA");
  assert.equal(avatarInitials("Álvaro de Souza"), "AS");
  assert.equal(avatarInitials("Maria da Silva"), "MS");
  assert.equal(avatarInitials("Cher"), "C");
  assert.equal(avatarInitials(""), "?");
  assert.equal(avatarInitials("   "), "?");
});

const PATIENT = {
  birthDate: new Date("1984-03-09T00:00:00Z"),
  id: 7,
  identifier: [{ value: "12345678901" }],
  isDraft: false,
  name: "Marina Pires Alves",
};

test("a result row has what the list shows, and nothing else", () => {
  const row = toSearchRow(PATIENT, { now: "2026-12-01T12:00:00Z", timeZone: "America/Bahia" });

  assert.deepEqual(row, {
    age: "42 anos",
    birthDate: "1984-03-09",
    id: 7,
    identifier: "***.456.789-**",
    initials: "MA",
    isDraft: false,
    name: "Marina Pires Alves",
  });
});

test("a patient without birth date or identifier still gives a row", () => {
  const row = toSearchRow({ ...PATIENT, birthDate: null, identifier: [], isDraft: true }, { timeZone: "America/Bahia" });

  assert.equal(row.birthDate, null);
  assert.equal(row.age, null);
  assert.equal(row.identifier, null);
  assert.equal(row.isDraft, true);
});

test("the row never carries the unmasked identifier, even as an extra field", () => {
  const row = toSearchRow(PATIENT, { timeZone: "America/Bahia" });

  assert.ok(!JSON.stringify(row).includes("12345678901"));
  assert.ok(!JSON.stringify(row).includes("identifier\":[{"));
});

test("a query that is only a date searches by birth date, in day/month/year or ISO form", () => {
  assert.equal(parseBirthDateQuery("09/03/1984"), "1984-03-09");
  assert.equal(parseBirthDateQuery("9/3/1984"), "1984-03-09");
  assert.equal(parseBirthDateQuery("1984-03-09"), "1984-03-09");
  assert.equal(parseBirthDateQuery("  09/03/1984  "), "1984-03-09");
  assert.equal(parseBirthDateQuery("29/02/2024"), "2024-02-29");
});

test("anything else is a name or identifier search, including dates that do not exist", () => {
  for (const other of ["0050-03-09", "50/03/0009", "1899-12-31", "31/12/1899", "nome 1984-03-09", "1984-03-09 nome", "x1984-03-09", "09/03/1984x"]) {
    assert.equal(parseBirthDateQuery(other), null, other);
  }
  assert.equal(parseBirthDateQuery("1900-01-01"), "1900-01-01");
  assert.equal(parseBirthDateQuery("01/01/1900"), "1900-01-01");
  for (const other of ["", "Marina", "marina 09/03/1984", "09/03", "09-03-1984", "31/02/1984", "29/02/2023", "00/01/1984", "13/13/1984", "12345678901", "1984-3-9", "09/03/84"]) {
    assert.equal(parseBirthDateQuery(other), null, other);
  }
});

test("a birth date reads day first, straight from the text, and anything else is nothing", () => {
  assert.equal(formatBirthDate("1984-03-09"), "09/03/1984");
  assert.equal(formatBirthDate("2000-12-31"), "31/12/2000");
  for (const other of [null, "", "09/03/1984", "1984-3-9", "1984-03-09T00:00:00Z"]) {
    assert.equal(formatBirthDate(other), null, String(other));
  }
});
