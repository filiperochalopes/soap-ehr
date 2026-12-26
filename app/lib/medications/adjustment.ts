/** Wiring between the medications found in the note and the statin adjustment calculator. Pure. */
import type { DetectedMedication, MedicationAnswers } from "./detect";

export const STATIN_TOOL = "ajuste_estatina";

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

const number = (value: unknown) => String(value).replace(".", ",");

/** One line with what was really sent, so the clinician can check what the result was calculated from. */
function describeSentData(args: Record<string, unknown>): string {
  const medications = (Array.isArray(args.medicacoes) ? args.medicacoes : []).map((item: Record<string, unknown>) => {
    const times = Number(item.vezes_ao_dia ?? 1);
    return [item.nome, item.dose_mg == null ? "sem dose" : `${number(item.dose_mg)} mg`, times > 1 ? `${times}x/dia` : ""].filter(Boolean).join(" ");
  });
  const parts = [
    `risco ${String(args.categoria_risco).replace("_", " ")}`,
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
