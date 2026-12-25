/**
 * The content of the audit page of the measurement codes: prints the page data as JSON. Codes, units and labels come from
 * the application; only the questions, the alternatives and the invented examples are written here. Every example goes
 * through the real extractor, and the run stops if it is not read as shown. Built by build.py.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { MEASUREMENT_CATALOG, MEASUREMENT_KINDS, type MeasurementKind } from "../../../app/lib/enrichment/catalog";
import { readLabs } from "../../../app/lib/enrichment/labs";
import { componentCode, MEASUREMENT_CODES } from "../../../app/lib/enrichment/terminology";
import { readVitals } from "../../../app/lib/enrichment/vitals";

type Code = { code: string; name: string; system: "LOINC" | "SNOMED" };
type Alternative = { codes: Code[]; hint: string; label: string };
type Copy = {
  alternatives?: Alternative[];
  /** What the note may say, and what the application makes of it. */
  examples: Array<[written: string, read: string]>;
  /** Plain Portuguese for the proposed code. */
  meaning: string;
  /** Only for the ones that need judgement: what is at stake. */
  why?: string[];
  remark?: string;
};

const L = (code: string, name: string): Code => ({ code, name, system: "LOINC" });
const S = (code: string, name: string): Code => ({ code, name, system: "SNOMED" });
const UMBILICUS = L("8280-0", "Waist Circumference at umbilicus by Tape measure");
const AUTOMATED = "O código proposto não afirma o método. O alternativo diz \"contagem automatizada\", que a nota não informa.";

/** In this order on the page: first the ones that can go either way. */
const COPY: Record<MeasurementKind, Copy> = {
  blood_glucose: {
    alternatives: [
      { codes: [L("1558-6", "Fasting glucose [Mass/volume] in Serum or Plasma")], hint: "1558-6 em todos os casos", label: "Sempre glicose de jejum" },
      { codes: [L("2345-7", "Glucose [Mass/volume] in Serum or Plasma"), L("1558-6", "Fasting glucose [Mass/volume] in Serum or Plasma")], hint: "1558-6 quando estiver escrito; 2345-7 no resto. Exige mudar o leitor", label: "Jejum só quando a nota disser" },
    ],
    examples: [["Lab (20/11/2026) Glicose 98", "98 mg/dL"], ["Lab (20/11/2026) Glicemia de jejum 98", "98 mg/dL"]],
    meaning: "Glicose no sangue, sem dizer se foi em jejum",
    why: ["Hoje as duas formas acima viram o mesmo exame, e a palavra \"jejum\" se perde.", "Dizer sempre \"jejum\" pode estar errado; não dizer nunca joga fora uma informação que às vezes está na nota."],
  },
  body_temperature: {
    alternatives: [
      { codes: [L("8328-7", "Axillary temperature")], hint: "8328-7 em todos os casos", label: "Sempre axilar" },
      { codes: [L("8310-5", "Body temperature"), L("8328-7", "Axillary temperature")], hint: "8328-7 com \"Tax\" ou \"axilar\"; 8310-5 no resto. Exige mudar o leitor", label: "Axilar só quando a nota disser" },
    ],
    examples: [["Tax 36,5", "36,5 °C"], ["Temperatura 36,6 ºC", "36,6 °C"]],
    meaning: "Temperatura corporal, sem dizer onde foi medida",
    why: ["\"Tax\" quer dizer temperatura axilar, mas hoje o app guarda só o número. O local se perde."],
  },
  waist_circumference: {
    alternatives: [
      { codes: [UMBILICUS], hint: "8280-0, com fita métrica", label: "Cintura na altura do umbigo" },
      { codes: [S("1162535003", "Waist circumference at midpoint between lowest rib and iliac crest")], hint: "SNOMED 1162535003", label: "Ponto médio entre a última costela e a crista ilíaca" },
    ],
    examples: [["CC 89 cm", "89 cm"], ["Circunferência da cintura 92", "92 cm"]],
    meaning: "Circunferência da cintura, sem dizer o ponto exato",
    why: ["\"CC\" com \"cm\" é lido como cintura. Se para você \"CC\" for outra medida, escolha \"Outra resposta\".", "Se você mede sempre no mesmo ponto, um código que diz o ponto é mais preciso."],
  },
  abdominal_circumference: {
    alternatives: [
      { codes: [UMBILICUS], hint: "8280-0, com fita métrica", label: "Medida na altura do umbigo" },
      { codes: [S("276361009", "Waist circumference")], hint: "junta as duas numa série só. Exige mudar o app", label: "É a mesma medida que a cintura" },
    ],
    examples: [["CA 97 cm", "97 cm"], ["Circunferência abdominal 104", "104 cm"]],
    meaning: "Circunferência abdominal, separada da cintura",
    why: ["\"CA\" com \"cm\" é lido como circunferência abdominal, num gráfico separado do da cintura.", "Como você usa as duas siglas: são pontos diferentes do corpo ou a mesma medida?"],
  },
  hematocrit: {
    alternatives: [
      { codes: [L("4544-3", "Hematocrit [Volume Fraction] of Blood by Automated count")], hint: "4544-3; afirma um método que a nota não diz", label: "Por contagem automatizada" },
      { codes: [L("20570-8", "Hematocrit [Volume Fraction] of Blood by calculation")], hint: "20570-8; afirma um método que a nota não diz", label: "Calculado" },
    ],
    examples: [["Lab (20/11/2026) Ht 41,2", "41,2 %"]],
    meaning: "Hematócrito, sem dizer o método",
    why: ["No LOINC, todos os códigos de hematócrito no sangue encontrados dizem o método. Por isso propus o SNOMED, que não diz.", "O custo: sistemas que só entendem LOINC não reconhecem este exame."],
  },
  vitamin_d: {
    alternatives: [{ codes: [L("1989-3", "25-hydroxyvitamin D3 [Mass/volume] in Serum or Plasma")], hint: "1989-3", label: "Só a D3" }],
    examples: [["Lab (20/11/2026) Vitamina D 28", "28 ng/mL"], ["Lab (20/11/2026) 25-OH vitamina D3 28", "28 ng/mL"]],
    meaning: "25-hidroxivitamina D total (D2 mais D3)",
    why: ["\"Vitamina D\", \"25-OH D\" e \"D3\" viram o mesmo exame.", "O laudo pode trazer o total ou só a D3, e a nota nem sempre diz qual."],
  },
  ldl_cholesterol: {
    alternatives: [
      { codes: [L("13457-7", "Cholesterol in LDL [Mass/volume] in Serum or Plasma by calculation")], hint: "13457-7", label: "LDL calculado" },
      { codes: [L("18262-6", "Cholesterol in LDL [Mass/volume] in Serum or Plasma by Direct assay")], hint: "18262-6", label: "LDL medido direto" },
    ],
    examples: [["Lab (20/11/2026) LDL 118", "118 mg/dL"]],
    meaning: "Colesterol LDL, sem dizer se foi calculado ou medido",
    why: ["Parte dos laboratórios calcula o LDL e parte mede. A nota não informa."],
  },
  capillary_glucose: {
    alternatives: [{ codes: [L("41653-7", "Glucose [Mass/volume] in Capillary blood by Glucometer")], hint: "41653-7", label: "Capilar medida com glicosímetro" }],
    examples: [["HGT 110", "110 mg/dL"], ["Glicemia capilar em jejum 98", "98 mg/dL"]],
    meaning: "Glicose no sangue capilar, sem dizer o aparelho",
    why: ["HGT e dextro são feitos com glicosímetro, então o código alternativo pode ser o mais exato.", "As palavras \"jejum\" e \"pós-prandial\" são aceitas, mas não ficam guardadas em nenhuma das opções."],
  },
  blood_pressure: { examples: [["PA 130x85", "130 / 85 mmHg"], ["PA 13x8", "130 / 80 mmHg"]], meaning: "Pressão arterial: um registro com sistólica e diastólica", remark: "Braço e posição, quando escritos, não ficam guardados." },
  body_weight: { alternatives: [{ codes: [L("3141-9", "Body weight Measured")], hint: "3141-9; afirma que foi aferido", label: "Peso medido" }], examples: [["Peso 72,5 kg", "72,5 kg"]], meaning: "Peso corporal" },
  body_height: { alternatives: [{ codes: [L("3137-7", "Body height Measured")], hint: "3137-7; afirma que foi aferida", label: "Altura medida" }], examples: [["Altura 1,67 m", "167 cm"]], meaning: "Altura" },
  body_mass_index: { examples: [], meaning: "Índice de massa corporal", remark: "O app calcula com o peso e a altura da mesma nota. Um IMC escrito na nota não é lido." },
  heart_rate: { examples: [["FC 78 bpm", "78 por minuto"]], meaning: "Frequência cardíaca" },
  respiratory_rate: { examples: [["FR 16 irpm", "16 por minuto"]], meaning: "Frequência respiratória", remark: "\"FR 18\" sem unidade não é lido, porque pode ser fator reumatoide." },
  oxygen_saturation: { examples: [["SpO2 97%", "97 %"]], meaning: "Saturação de oxigênio por oximetria de pulso", remark: "No FHIR vai junto o código genérico 2708-6, exigido pelo padrão." },
  hba1c: { alternatives: [{ codes: [L("17856-6", "Hemoglobin A1c/Hemoglobin.total in Blood by HPLC")], hint: "17856-6; afirma o método", label: "Hemoglobina glicada por HPLC" }], examples: [["Lab (20/11/2026) HbA1c 6,1%", "6,1 %"]], meaning: "Hemoglobina glicada (A1c), em porcentagem" },
  total_cholesterol: { examples: [["Lab (20/11/2026) CT 187", "187 mg/dL"]], meaning: "Colesterol total" },
  hdl_cholesterol: { examples: [["Lab (20/11/2026) HDL 52", "52 mg/dL"]], meaning: "Colesterol HDL" },
  triglycerides: { examples: [["Lab (20/11/2026) TG 143", "143 mg/dL"]], meaning: "Triglicerídeos" },
  creatinine: { examples: [["Lab (20/11/2026) Cr 0,92", "0,92 mg/dL"]], meaning: "Creatinina no sangue" },
  urea: { examples: [["Lab (20/11/2026) Ureia 34", "34 mg/dL"]], meaning: "Ureia no sangue", remark: "É a ureia, não o nitrogênio ureico (BUN), que é outro exame com valores bem menores." },
  sodium: { examples: [["Lab (20/11/2026) Na 139", "139 mEq/L"]], meaning: "Sódio no sangue", remark: "Para o sódio, mEq/L e mmol/L têm o mesmo valor." },
  potassium: { examples: [["Lab (20/11/2026) K 4,3", "4,3 mEq/L"]], meaning: "Potássio no sangue", remark: "Para o potássio, mEq/L e mmol/L têm o mesmo valor." },
  uric_acid: { examples: [["Lab (20/11/2026) Ácido úrico 5,4", "5,4 mg/dL"]], meaning: "Ácido úrico no sangue" },
  ast: { examples: [["Lab (20/11/2026) TGO 23", "23 U/L"]], meaning: "TGO (AST)" },
  alt: { examples: [["Lab (20/11/2026) TGP 27", "27 U/L"]], meaning: "TGP (ALT)" },
  ggt: { examples: [["Lab (20/11/2026) GGT 31", "31 U/L"]], meaning: "Gama-GT" },
  tsh: { examples: [["Lab (20/11/2026) TSH 2,14", "2,14 mUI/L"]], meaning: "TSH", remark: "mUI/L e µUI/mL têm o mesmo valor." },
  free_t4: { examples: [["Lab (20/11/2026) T4 livre 1,12", "1,12 ng/dL"]], meaning: "T4 livre", remark: "Em outra unidade, como pmol/L, o resultado não é lido." },
  hemoglobin: { examples: [["Lab (20/11/2026) Hb 13,6", "13,6 g/dL"]], meaning: "Hemoglobina no sangue" },
  mcv: { alternatives: [{ codes: [L("787-2", "MCV [Entitic mean volume] in Red Blood Cells by Automated count")], hint: "787-2; afirma o método", label: "VCM por contagem automatizada" }], examples: [["Lab (20/11/2026) VCM 88", "88 fL"]], meaning: "Volume corpuscular médio", remark: AUTOMATED },
  leukocytes: { alternatives: [{ codes: [L("6690-2", "Leukocytes [#/volume] in Blood by Automated count")], hint: "6690-2; afirma o método", label: "Leucócitos por contagem automatizada" }], examples: [["Lab (20/11/2026) Leuco 6430", "6,43 mil/µL"]], meaning: "Leucócitos no sangue", remark: AUTOMATED },
  platelets: { alternatives: [{ codes: [L("777-3", "Platelets [#/volume] in Blood by Automated count")], hint: "777-3; afirma o método", label: "Plaquetas por contagem automatizada" }], examples: [["Lab (20/11/2026) Plaquetas 241", "241 mil/µL"]], meaning: "Plaquetas no sangue", remark: AUTOMATED },
  ferritin: { examples: [["Lab (20/11/2026) Ferritina 86", "86 ng/mL"]], meaning: "Ferritina" },
  vitamin_b12: { examples: [["Lab (20/11/2026) B12 412", "412 pg/mL"]], meaning: "Vitamina B12" },
  psa_total: { examples: [["Lab (20/11/2026) PSA 1,3", "1,3 ng/mL"]], meaning: "PSA total", remark: "\"PSA\" sozinho é lido como total. PSA livre não é lido." },
};

const UNITS: Record<string, string> = { "/min": "por minuto", "10*3/uL": "mil/µL", Cel: "°C", "kg/m2": "kg/m²", "m[IU]/L": "mUI/L", "meq/L": "mEq/L", "mm[Hg]": "mmHg" };
const unitOf = (unit: string) => UNITS[unit] ?? unit;
const number = (value: number) => String(value).replace(".", ",");

/** What the application really reads in the text, written as on the page. */
function readBack(kind: MeasurementKind, text: string) {
  const facts = [...readVitals(text).facts, ...readLabs(text, "2026-12-01").facts];
  if (facts.length !== 1 || facts[0]!.kind !== kind) {
    throw new Error(`Example not read as ${kind}: ${text}`);
  }
  const fact = facts[0]!;
  return `${fact.kind === "blood_pressure" ? `${fact.systolic} / ${fact.diastolic}` : number(fact.value)} ${unitOf(fact.unit)}`;
}

const systemOf = (kind: MeasurementKind) => (MEASUREMENT_CODES[kind].system === "http://loinc.org" ? "LOINC" : "SNOMED");
const kinds = Object.keys(COPY) as MeasurementKind[];
if (kinds.length !== MEASUREMENT_KINDS.length || MEASUREMENT_KINDS.some((kind) => !COPY[kind])) {
  throw new Error("The page and the catalog do not have the same kinds.");
}

const verify: Array<Code & { conceptId?: number }> = [];
const cards = kinds.map((kind, index) => {
  const copy = COPY[kind];
  const { label, values } = MEASUREMENT_CATALOG[kind];
  const proposed = MEASUREMENT_CODES[kind];
  verify.push({ code: proposed.code, conceptId: proposed.conceptId, name: proposed.display, system: systemOf(kind) });
  const parts = values.length > 1 ? values.map((value) => ({ label: value.label, ...componentCode(kind, value.component) })) : [];
  parts.forEach((part) => verify.push({ code: part.code, conceptId: part.conceptId, name: part.display, system: "LOINC" }));
  (copy.alternatives ?? []).forEach((alternative) => verify.push(...alternative.codes));
  for (const [written, read] of copy.examples) {
    if (readBack(kind, written) !== read) {
      throw new Error(`${kind}: "${written}" is read as "${readBack(kind, written)}", not "${read}"`);
    }
  }
  const rows = [
    ["Proposto", `${systemOf(kind)} ${proposed.code}`, proposed.display],
    ...parts.map((part) => [part.label, `LOINC ${part.code}`, part.display]),
    ...(copy.alternatives ?? []).flatMap((alternative) =>
      alternative.codes.filter((code) => code.code !== proposed.code).map((code) => [alternative.label, `${code.system} ${code.code}`, code.name]),
    ),
  ];
  return {
    badge: copy.why ? "precisa do seu julgamento" : "conferência rápida",
    control: {
      kind: "choice",
      note: { label: "Anotação (obrigatória em \"Outra resposta\")", required_when: "outro", store: `row:${kind}` },
      options: [
        { hint: `${systemOf(kind)} ${proposed.code} (proposta)`, label: copy.meaning, tone: "ok", value: "aprovar" },
        ...(copy.alternatives ?? []).map((alternative, at) => ({ hint: alternative.hint, label: alternative.label, tone: "neutro", value: `alternativa_${at + 1}` })),
        { hint: "fica só no gráfico do prontuário", label: "Não enviar", tone: "no", value: "nao_enviar" },
        { hint: "escreva na anotação", label: "Outra resposta", tone: "duvida", value: "outro" },
      ],
      question: "o que este valor representa quando sai do prontuário?",
      store: `row:${kind}`,
    },
    id: kind,
    nav: label,
    num: index + 1,
    sections: [
      ...(copy.why ? [{ items: copy.why, label: "Por que pede julgamento" }] : []),
      ...(copy.examples.length ? [{ label: "Exemplos inventados", table: { headers: ["Escrito na nota", "Como o app lê"], rows: copy.examples } }] : []),
      { label: "Unidade", paras: [`Sai em ${[...new Set(values.map((value) => unitOf(value.unit)))].join(", ")}.${copy.remark ? ` ${copy.remark}` : ""}`] },
      { label: "Códigos (nome oficial em inglês)", table: { headers: ["Opção", "Código", "Nome oficial"], rows } },
    ],
    title: label,
  };
});

const judged = cards.filter((card) => card.badge === "precisa do seu julgamento").length;
if (cards.slice(0, judged).some((card) => card.badge !== "precisa do seu julgamento")) {
  throw new Error("The ones that need judgement must come first.");
}
const sources = ["catalog.ts", "labs.ts", "terminology.ts", "vitals.ts"].map((name) => `app/lib/enrichment/${name}`);

console.log(
  JSON.stringify({
    page: {
      allowed: ["pendente", "aprovar", "alternativa_1", "alternativa_2", "nao_enviar", "outro"],
      artifact_id: "soap-ehr-codigos-medidas-v1",
      boundary: "Só códigos públicos e exemplos inventados. Nenhum dado de paciente.",
      cards,
      check_ids: [],
      enums: {},
      extra_default: {},
      fingerprints: Object.fromEntries(sources.map((name) => [name, createHash("sha256").update(readFileSync(name)).digest("hex")])),
      glossary: [
        ["LOINC", "catálogo internacional de códigos para exames e medidas; é o mais usado para trocar resultados"],
        ["SNOMED", "vocabulário clínico internacional; usado aqui quando o LOINC afirma algo que a nota não diz"],
        ["Quando sai do prontuário", "ao ser lido por outro sistema (FHIR), pela base de pesquisa sem identificação (OMOP) ou pelo agente (MCP)"],
        ["Método", "como o laboratório fez o exame, por exemplo contagem automatizada ou cálculo"],
      ],
      intro: [
        `Os ${judged} primeiros itens pedem seu julgamento. Os outros ${cards.length - judged} são conferência rápida: a tecla 1 aprova.`,
        "Preencha \"revisor\" e, no fim, clique em Exportar e me envie o arquivo. Pode parar no meio e exportar assim mesmo.",
        "Nada muda no prontuário por esta página, e o gráfico continua igual. O rascunho fica só neste navegador.",
      ],
      options: [],
      rows: cards.map((card) => ({ id: card.id })),
      step: "codigos-medidas",
      title: "Códigos das medidas e exames do prontuário",
    },
    verify,
  }),
);
