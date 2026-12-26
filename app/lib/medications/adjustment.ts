/** Wiring between the medications found in the note and the statin adjustment calculator. Pure. */
import { foldText, type DetectedMedication, type MedicationAnswers } from "./detect";

export const STATIN_TOOL = "ajuste_estatina";

const CATEGORY = "(muito alto|alto|intermediario|baixo|extremo)(?![a-z])";
const CARDIOVASCULAR = String.raw`(?:risco[ \t]+(?:cardiovascular|cv|cardiaco)|(?<![a-z])rcv)(?![a-z])`;
const LINK = String.raw`(?:[ \t:=(\-–]|\d+(?:[.,]\d+)?[ \t]*%|(?<![a-z])(?:e|de|em|10 anos|global|final|atual|estimado|calculado|classificado|como|categoria)(?![a-z]))*`;
const WRITTEN_CATEGORY_RE = new RegExp(
  `${CARDIOVASCULAR}${LINK}(?<![a-z])${CATEGORY}|(?<![a-z])${CATEGORY}[ \\t]+${CARDIOVASCULAR}`,
  "g",
);

/**
 * Cardiovascular risk category written in the current note, or null. Read by rule, not by the model, which once took
 * "baixo risco de queda" for it. It has to be named as cardiovascular; two different ones count as none.
 */
export function findWrittenCategory(soapText: string): string | null {
  const current = soapText.normalize("NFC").split("--- Histórico anterior ---")[0]!; // an old category may be outdated
  const found = new Set([...foldText(current).matchAll(WRITTEN_CATEGORY_RE)].map((match) => (match[1] ?? match[2])!.replace(" ", "_")));
  return found.size === 1 ? [...found][0]! : null;
}

/** LangChain prefixes tool names with the server key ("mcp__calc__ajuste_estatina"). */
export function isStatinTool(toolName?: string): boolean {
  return toolName === STATIN_TOOL || toolName?.endsWith(`__${STATIN_TOOL}`) === true;
}

/** Reads the clinician's answers sent by the card; anything malformed is ignored, so the question is asked again. */
export function parseMedicationAnswers(raw: unknown): MedicationAnswers {
  if (typeof raw !== "string" || !raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, string | null] => entry[1] === null || typeof entry[1] === "string"),
    );
  } catch {
    return {};
  }
}

/** The recognized medications, as the block appended to the model's request. */
export function describeMedications(medications: readonly DetectedMedication[]): string {
  if (!medications.length) {
    return "Antilipêmicos reconhecidos pelo catálogo do prontuário: nenhum.";
  }
  const lines = medications.map(({ ingredients, written }) => {
    const parts = ingredients.map(({ doseMg, name }) => `${name} (${doseMg === null ? "dose não identificada" : `${doseMg} mg`})`);
    return `- "${written.replace(/\s+/g, " ")}" = ${parts.join(" + ")}`;
  });
  return ["Antilipêmicos reconhecidos pelo catálogo do prontuário (dose por unidade):", ...lines].join("\n");
}

type ToolCall = { name: string; args: Record<string, unknown> };

const number = (value: unknown) => String(typeof value === "number" ? Math.round(value * 10) / 10 : value).replace(".", ",");

export function spellCategory(category: unknown): string {
  return String(category).replace("_", " ").replace("intermediario", "intermediário");
}

/** One line with what was really sent, so the clinician can check what the result was calculated from. */
function describeSentData(args: Record<string, unknown>): string {
  const medications = (Array.isArray(args.medicacoes) ? args.medicacoes : []).map((item: Record<string, unknown>) => {
    const times = Number(item.vezes_ao_dia ?? 1);
    return [item.nome, item.dose_mg == null ? "sem dose" : `${number(item.dose_mg)} mg`, times > 1 ? `${times}x/dia` : ""].filter(Boolean).join(" ");
  });
  const parts = [
    `risco ${spellCategory(args.categoria_risco)}`,
    `LDL-c ${number(args.ldl_mg_dl)} mg/dL`,
    ...(args.ldl_basal_mg_dl == null ? [] : [`LDL-c antes do tratamento ${number(args.ldl_basal_mg_dl)} mg/dL`]),
    medications.length ? `em uso de ${medications.join(", ")}` : "sem antilipêmico em uso",
  ];
  return `**Dados usados:** ${parts.join("; ")}.`;
}

/**
 * The calculator already writes its own report: show that text instead of the model's version of it.
 * Null when there is no successful result, and then the model's answer (what is missing) is shown.
 */
export function statinReport(toolCalls: readonly ToolCall[], results: ReadonlyArray<{ raw: unknown }>): string | null {
  const raw = results.at(-1)?.raw as { human_readable?: unknown; status?: unknown } | null | undefined;
  const call = toolCalls.filter((item) => isStatinTool(item.name)).at(-1);
  if (!call || raw?.status !== "ok" || typeof raw.human_readable !== "string") return null;
  return `${describeSentData(call.args)}\n\n${raw.human_readable}`;
}

type RiskPayload = {
  avisos?: string[];
  resultado?: {
    aggravating_factors_present?: Array<{ label: string }>;
    direct_classifiers_present?: Array<{ label: string }>;
    inputs_used?: Record<string, unknown>;
    prevent?: {
      can_calculate?: boolean;
      missing_required?: Array<{ label: string }>;
      risks_10y_percent?: { total_cvd: number };
      risks_30y_percent?: { total_cvd: number };
    };
    risk_category?: string;
  };
};

const labels = (items: Array<{ label: string }> = []) => items.map((item) => item.label).join("; ");

/** Summary of a successful risk calculation, written from its data so that it can be checked against the note. */
export function riskReport(payload: Record<string, unknown>): string {
  const { avisos = [], resultado = {} } = payload as RiskPayload;
  const { inputs_used: used = {}, prevent = {} } = resultado;
  const yesNo = (value: unknown) => (value === true ? "sim" : value === false ? "não" : "não informado");
  const measures: Array<[string, unknown, string]> = [
    ["", used.age, " anos"],
    ["PAS ", used.sbp_mmhg, " mmHg"],
    ["HDL-c ", used.hdl_mg_dl, " mg/dL"],
    ["LDL-c ", used.ldl_mg_dl, " mg/dL"],
    ["HbA1c ", used.hba1c, "%"],
    ["TFG ", used.egfr, " mL/min/1,73 m²"],
    ["IMC ", used.bmi, " kg/m²"],
  ];
  const data = [
    ...measures.filter(([, value]) => value != null).map(([label, value, unit]) => `${label}${number(value)}${unit}`),
    `diabetes: ${yesNo(used.diabetes)}`,
    `tabagismo: ${yesNo(used.smoking)}`,
    `anti-hipertensivo: ${yesNo(used.on_antihypertensive)}`,
  ];
  const lines = [
    prevent.can_calculate
      ? `PREVENT: ${number(prevent.risks_10y_percent?.total_cvd)}% em 10 anos e ${number(prevent.risks_30y_percent?.total_cvd)}% em 30 anos (doença cardiovascular total)`
      : `PREVENT não calculado; falta: ${labels(prevent.missing_required) || "dado obrigatório"}`,
    resultado.direct_classifiers_present?.length ? `Critérios: ${labels(resultado.direct_classifiers_present)}` : "",
    resultado.aggravating_factors_present?.length ? `Agravantes: ${labels(resultado.aggravating_factors_present)}` : "",
    `Dados usados no risco: ${data.join("; ")}`,
    ...avisos.map((text) => text.replace(/ \([a-z_]+\)/g, "")), // field names of the calculator
    "Considera só o que está na nota: outros dados podem mudar a categoria",
  ];
  return [
    `**Risco cardiovascular calculado: ${spellCategory(resultado.risk_category)}.** A categoria não estava escrita na nota.`,
    "",
    ...lines.filter(Boolean).map((line) => `- ${line.replace(/\.$/, "")}.`),
  ].join("\n");
}
