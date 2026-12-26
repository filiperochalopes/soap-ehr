import { parseToolPayload, runSingleToolAgent, type AgentResult } from "~/lib/ai/mcp.server";
import { findWrittenCategory, riskReport, spellCategory } from "~/lib/medications/adjustment";

const RISK_TOOL = {
  toolName: "diretriz_br_dislipidemia_2025_risco_cardiovascular",
  toolTitle: "Diretriz BR Dislipidemia 2025 - Risco Cardiovascular",
};

type Input = Parameters<typeof runSingleToolAgent>[0];

type RiskResult = { risk_category?: unknown; inputs_used?: { age?: unknown; ldl_mg_dl?: unknown; sex?: unknown } };

/** The model once sent another age: the risk only counts when it was calculated for this patient. */
function checkPatient(used: RiskResult["inputs_used"], patient: Input["patientMeta"]) {
  const age = /^(\d+) anos?\b/.exec(patient.ageLabel)?.[1];
  if ((age && used?.age !== Number(age)) || used?.sex !== patient.sex) {
    throw new Error("O risco foi calculado com idade ou sexo diferentes do cadastro. Execute novamente.");
  }
}

/** Runs the statin calculator with a category the system defined, and refuses a result made with any other. */
async function adjust(input: Input, category: string, ldl?: unknown): Promise<AgentResult> {
  const adjusted = await runSingleToolAgent({
    ...input,
    soapText: `Categoria de risco cardiovascular: ${spellCategory(category)}.${typeof ldl === "number" ? ` LDL-c mais recente: ${ldl} mg/dL.` : ""}\n\n${input.soapText}`,
  });
  const used = parseToolPayload(adjusted.toolResults.at(-1)?.raw)?.resultado as { categoria_risco?: unknown } | undefined;
  if (used && used.categoria_risco !== category) {
    throw new Error("O ajuste não usou a categoria de risco definida. Execute novamente.");
  }
  return adjusted;
}

/**
 * Statin adjustment. The category written in the note is used as it is; without one, the risk calculator runs first
 * and its category is used and reported together. The model never supplies a category of its own.
 */
export async function runStatinAdjustment(input: Input): Promise<AgentResult> {
  const written = findWrittenCategory(input.soapText);
  if (written) return adjust(input, written);

  const risk = await runSingleToolAgent({ ...input, ...RISK_TOOL, quiet: true });
  const payload = parseToolPayload(risk.toolResults.at(-1)?.raw);
  const result = payload?.resultado as RiskResult | undefined;
  const category = payload?.status === "ok" && typeof result?.risk_category === "string" ? result.risk_category : null;

  if (!category) {
    const labels = (Array.isArray(payload?.faltantes) ? payload.faltantes : []).map((item: { label?: unknown }) => `- ${String(item.label)}`);
    if (labels.length && result?.inputs_used?.ldl_mg_dl == null) labels.push("- LDL-c");
    const request = labels.length ? `## Informações adicionais solicitadas\n\n${labels.join("\n")}` : risk.narrative;
    return {
      narrative: `A categoria de risco cardiovascular não está escrita na nota, e faltam dados para calculá-la. Informe os dados abaixo ou registre a categoria (por exemplo, "Risco cardiovascular alto").\n\n${request}`,
      toolResults: risk.toolResults,
    };
  }

  checkPatient(result?.inputs_used, input.patientMeta);
  const adjusted = await adjust(input, category, result?.inputs_used?.ldl_mg_dl);
  return {
    narrative: `${riskReport(payload!)}\n\n---\n\n${adjusted.narrative}`,
    toolResults: [...risk.toolResults, ...adjusted.toolResults],
  };
}
