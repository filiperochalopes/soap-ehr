import assert from "node:assert/strict";
import test from "node:test";

import { PrivacyFailure } from "./failure";
import { PRIVACY_POLICY_VERSION, protectClinicalText, type NerDetections } from "./protect";
import { scrubClinicalText } from "./scrub";

const NONE: NerDetections = { bertimbau: [], noharm: [] };

function spanOf(text: string, needle: string, nth = 0) {
  let from = -1;
  for (let count = 0; count <= nth; count += 1) {
    from = text.indexOf(needle, from + 1);
  }
  assert.notEqual(from, -1, "needle must occur in the text");
  return { start: from, end: from + needle.length, score: 0.9 };
}

function failureCode(run: () => unknown) {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof PrivacyFailure, "must fail with a PrivacyFailure");
    return error;
  }
  assert.fail("expected a PrivacyFailure");
}

test("the policy version names the rule set that is applied", () => {
  assert.match(PRIVACY_POLICY_VERSION, /^[a-z0-9.-]+$/);
});

test("without detections the result matches the legacy scrub, minus trimming", () => {
  const samples = [
    "CPF 123.456.789-09, tel (11) 91234-5678, a@b.com.br",
    "PA 130x85 mmHg, glicemia 142 mg/dL, HbA1c 7,4%, FC 76 bpm, peso 72,5 kg",
    "Marina veio com a mãe Rosa. Sra. Almeida refere dor.",
  ];
  const names = { patientName: "Marina Almeida", contactNames: ["Rosa Prates"] };
  for (const sample of samples) {
    assert.equal(protectClinicalText(sample, { names, detections: NONE }), scrubClinicalText(sample, names));
  }
  assert.equal(protectClinicalText("  Marina  ", { detections: NONE }), "  Marina  ");
});

test("a name found by only one of the two models is masked (doubt protects)", () => {
  const text = "Veio com a filha Zoelma Idenor e o genro Vilmar.";
  const out = protectClinicalText(text, {
    detections: {
      bertimbau: [spanOf(text, "Zoelma Idenor")],
      noharm: [spanOf(text, "Vilmar")],
    },
  });
  assert.equal(out, "Veio com a filha [PESSOA] e o genro [PESSOA].");
});

test("overlapping detections from the two models collapse into one placeholder", () => {
  const text = "Acompanhante Zoelma Idenor Prates chegou.";
  const out = protectClinicalText(text, {
    detections: {
      bertimbau: [spanOf(text, "Zoelma Idenor")],
      noharm: [spanOf(text, "Idenor Prates")],
    },
  });
  assert.equal(out, "Acompanhante [PESSOA] chegou.");
});

test("neighbouring detections separated only by whitespace become one placeholder", () => {
  const text = "Filha Zoelma\n  Idenor veio.";
  const out = protectClinicalText(text, {
    detections: { bertimbau: [spanOf(text, "Zoelma")], noharm: [spanOf(text, "Idenor")] },
  });
  assert.equal(out, "Filha [PESSOA] veio.");
});

test("a detection that cuts a word is widened to the whole word", () => {
  const text = "Filha Zoelma veio. Pai Antônio também.";
  const out = protectClinicalText(text, {
    detections: {
      bertimbau: [{ start: 6, end: 10, score: 0.8 }], // "Zoel"
      noharm: [{ start: 24, end: 29, score: 0.8 }], // "ntôni"
    },
  });
  assert.equal(out, "Filha [PESSOA] veio. Pai [PESSOA] também.");
});

test("positions are UTF-16 offsets: an emoji before the name does not shift the span", () => {
  const text = "😀 Veio com Zoelma Idenor.";
  const out = protectClinicalText(text, {
    detections: { bertimbau: [spanOf(text, "Zoelma Idenor")], noharm: [] },
  });
  assert.equal(out, "😀 Veio com [PESSOA].");
});

test("line breaks and surrounding whitespace are preserved", () => {
  const text = "\r\nS: filha Zoelma\r\n\r\nO: PA 120x80\r\n";
  const out = protectClinicalText(text, {
    detections: { bertimbau: [spanOf(text, "Zoelma")], noharm: [] },
  });
  assert.equal(out, "\r\nS: filha [PESSOA]\r\n\r\nO: PA 120x80\r\n");
});

test("a registered name wins over the model label on the same words", () => {
  const text = "Marina Almeida veio com Rosa Prates e Zoelma.";
  const out = protectClinicalText(text, {
    names: { patientName: "Marina Almeida", contactNames: ["Rosa Prates"] },
    detections: {
      bertimbau: [spanOf(text, "Marina Almeida"), spanOf(text, "Rosa Prates"), spanOf(text, "Zoelma")],
      noharm: [],
    },
  });
  assert.equal(out, "[PACIENTE] veio com [CONTATO] e [PESSOA].");
});

test("an identifier pattern wins over a model that tagged the same digits", () => {
  const text = "Zoelma, CPF 123.456.789-09, ligar.";
  const out = protectClinicalText(text, {
    detections: {
      bertimbau: [spanOf(text, "Zoelma"), { start: 12, end: 26, score: 0.5 }],
      noharm: [],
    },
  });
  assert.equal(out, "[PESSOA], CPF [REMOVIDO], ligar.");
});

test("a model span that overlaps a registered name widens the whole thing to that label", () => {
  const text = "Filha Zoelma Marina veio.";
  const out = protectClinicalText(text, {
    names: { patientName: "Marina Almeida" },
    detections: { bertimbau: [spanOf(text, "Zoelma Marina")], noharm: [] },
  });
  assert.equal(out, "Filha [PACIENTE] veio.");
});

test("clinical numbers and units are untouched when nothing is detected", () => {
  const text = "PA 130x85 mmHg, FC 76 bpm, peso 72,5 kg.";
  assert.equal(protectClinicalText(text, { detections: NONE }), text);
});

test("an out-of-range, empty, inverted or fractional span fails closed", () => {
  const text = "Filha Zoelma veio.";
  const bad = [
    { start: -1, end: 4, score: 1 },
    { start: 2, end: text.length + 1, score: 1 },
    { start: 5, end: 5, score: 1 },
    { start: 8, end: 6, score: 1 },
    { start: 1.5, end: 4, score: 1 },
    { start: Number.NaN, end: 4, score: 1 },
  ];
  for (const span of bad) {
    const error = failureCode(() => protectClinicalText(text, { detections: { bertimbau: [span], noharm: [] } }));
    assert.equal(error.code, "invalid_span");
    assert.equal(error.message, "invalid_span");
    assert.ok(!error.message.includes("Zoelma"));
  }
});

test("a span that splits a surrogate pair fails closed", () => {
  const text = "😀 Zoelma";
  const error = failureCode(() =>
    protectClinicalText(text, { detections: { bertimbau: [{ start: 1, end: 5, score: 1 }], noharm: [] } }),
  );
  assert.equal(error.code, "invalid_span");
});

test("a missing model key or a malformed list is a failure, not an empty detection", () => {
  const text = "Filha Zoelma veio.";
  const missing = { bertimbau: [spanOf(text, "Zoelma")] } as unknown as NerDetections;
  assert.equal(failureCode(() => protectClinicalText(text, { detections: missing })).code, "incomplete_detection");
  const wrong = { bertimbau: [], noharm: "none" } as unknown as NerDetections;
  assert.equal(failureCode(() => protectClinicalText(text, { detections: wrong })).code, "incomplete_detection");
});

test("neighbouring ranges of different labels stay separate placeholders", () => {
  const text = "Marina Zoelma veio.";
  const out = protectClinicalText(text, {
    names: { patientName: "Marina Almeida" },
    detections: { bertimbau: [spanOf(text, "Zoelma")], noharm: [] },
  });
  assert.equal(out, "[PACIENTE] [PESSOA] veio.");
});

test("a span that ends inside a surrogate pair fails closed", () => {
  const text = "Zoelma😀 veio";
  const error = failureCode(() =>
    protectClinicalText(text, { detections: { bertimbau: [{ start: 0, end: 7, score: 1 }], noharm: [] } }),
  );
  assert.equal(error.code, "invalid_span");
});

test("a letter outside the basic plane is part of the word that gets widened", () => {
  const text = "Filha 𝐙oelma veio."; // U+1D419 MATHEMATICAL BOLD CAPITAL Z, a letter written as a surrogate pair
  const start = text.indexOf("oelma");
  const out = protectClinicalText(text, { detections: { bertimbau: [{ start, end: start + 5, score: 0.9 }], noharm: [] } });
  assert.equal(out, "Filha [PESSOA] veio.");
  const trailing = "Filha Zoelm𝐚 veio.";
  const end = trailing.indexOf("Zoelm") + 5;
  const after = protectClinicalText(trailing, { detections: { noharm: [{ start: 6, end, score: 0.9 }], bertimbau: [] } });
  assert.equal(after, "Filha [PESSOA] veio.");
});

test("dates in the text are masked, in numeric, ISO and spelled-out forms", () => {
  const cases: Array<[string, string]> = [
    ["Retorno em 12/03/2026 para exames.", "Retorno em [DATA] para exames."],
    ["Consulta de 12-03-26 e 1.2.2025.", "Consulta de [DATA] e [DATA]."],
    ["Coleta 2026-03-12 sem jejum.", "Coleta [DATA] sem jejum."],
    ["Operou em 3 de março de 2019.", "Operou em [DATA]."],
    ["Parto no dia 1º de Maio.", "Parto no dia [DATA]."],
    ["Queixa desde dezembro de 2025.", "Queixa desde [DATA]."],
  ];
  for (const [input, expected] of cases) {
    assert.equal(protectClinicalText(input, { detections: NONE }), expected, input);
  }
});

test("clinical figures that look like fractions or ranges are not dates", () => {
  const text = "PA 13/8, 1/2 comprimido, 3x/semana, HbA1c 7,4%, peso 72,5 kg, 1.200 mg, 10 mg/dL, janeiro frio, 12 de 20 doses.";
  assert.equal(protectClinicalText(text, { detections: NONE }), text);
});

test("an identifier and a date next to each other keep their own labels", () => {
  const out = protectClinicalText("CPF 123.456.789-09 em 12/03/2026", { detections: NONE });
  assert.equal(out, "CPF [REMOVIDO] em [DATA]");
});

test("the same input always yields the same output", () => {
  const text = "Filha Zoelma Idenor e Marina Almeida, CPF 123.456.789-09.";
  const options = {
    names: { patientName: "Marina Almeida" },
    detections: { bertimbau: [spanOf(text, "Zoelma Idenor")], noharm: [spanOf(text, "Idenor")] },
  };
  assert.equal(protectClinicalText(text, options), protectClinicalText(text, options));
});

test("the initials of the record's own names are masked, alone or next to a name", () => {
  const names = { contactNames: ["Odete Ximenes"], patientName: "Rosângela Varela de Trindade" };
  for (const [text, expected] of [
    ["Paciente R.V.T., em seguimento.", "Paciente [PACIENTE], em seguimento."],
    ["R. V. T. refere tosse.", "[PACIENTE] refere tosse."],
    ["Paciente R.T. retorna.", "Paciente [PACIENTE] retorna."],
    ["Paciente R.V.T retorna.", "Paciente [PACIENTE] retorna."],
    ["Paciente R. Trindade nega dor.", "Paciente [PACIENTE] nega dor."],
    ["Rosângela T. refere melhora.", "[PACIENTE] refere melhora."],
    ["Orientei Rosângela V. Trindade.", "Orientei [PACIENTE]."],
    ["Mãe (O. Ximenes) e O.X. ligaram.", "Mãe ([CONTATO]) e [CONTATO] ligaram."],
  ] as const) {
    assert.equal(protectClinicalText(text, { detections: NONE, names }), expected);
    assert.equal(scrubClinicalText(text, names), expected, "the plugins and the summary use the same rule");
  }
});

test("a lone initial goes with the name only when it is the record's, and never cuts an abbreviation", () => {
  const names = { contactNames: ["Olga Varela"], patientName: "Rosângela Varela de Trindade" };
  for (const [text, expected] of [
    ["Sala B. Trindade", "Sala B. [PACIENTE]"],
    ["Rosângela B. nega dor.", "[PACIENTE] B. nega dor."],
    ["Dei a Rosângela V.O. 1 comprimido.", "Dei a [PACIENTE] V.O. 1 comprimido."], // by mouth
    ["O. V. Trindade ligou.", "[CONTATO] ligou."], // the contact's initials run into the patient's surname
  ] as const) {
    assert.equal(protectClinicalText(text, { detections: NONE, names }), expected);
    assert.equal(scrubClinicalText(text, names), expected);
  }
});

test("initials that are not the record's, or that are a clinical abbreviation in use, stay", () => {
  const same = (text: string, patientName: string) => assert.equal(protectClinicalText(text, { detections: NONE, names: { patientName } }), text);
  same("Uso de 2.000 U.I. ao dia. T. livre 1,1. r.v.t. RVT", "Rosângela Varela Trindade");
  same("P.A. 130x85 mmHg, P.A.: 128x82", "Paulo Araújo");
  same("F.C. 72 bpm", "Franciele Carvalho");
  same("H.D.A.: cefaleia há 3 dias. A.P.: sem alterações.", "Humberto Damasceno Araújo");
  same("A.P.: sem alterações.", "Abelardo Peixoto");
  // the same letters without the clinical use are the patient
  assert.equal(protectClinicalText("P.A. nega dor.", { detections: NONE, names: { patientName: "Paulo Araújo" } }), "[PACIENTE] nega dor.");
});

test("the name after a social-name cue is masked even when no model sees it", () => {
  for (const [text, expected] of [
    ["Prefere ser chamada de Iracema. Retorno em 30 dias.", "Prefere ser chamada de [PESSOA]. Retorno em 30 dias."],
    ["Nome social: Ticiane de Lisboa, 34 anos.", "Nome social: [PESSOA], 34 anos."],
    ["NOME SOCIAL TICIANE LISBOA", "NOME SOCIAL [PESSOA]"],
    ["Quer ser chamado por Otoniel", "Quer ser chamado por [PESSOA]"],
  ] as const) {
    assert.equal(protectClinicalText(text, { detections: NONE }), expected);
  }
  for (const text of ["Nome social não informado.", "Nome social: não usa.", "Prefere ser chamada de manhã.", "Foi chamada de urgência."]) {
    assert.equal(protectClinicalText(text, { detections: NONE }), text);
  }
});
