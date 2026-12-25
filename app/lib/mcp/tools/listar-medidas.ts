/**
 * `listar_medidas`: the measurements read from the notes of one patient, newest first. Same code, same protected load and
 * same refusals as `listar_registros`. Every value says where it came from and whether anybody checked it.
 */
import { z } from "zod";

import { archetypeOf, MEASUREMENT_KINDS, type MeasurementKind } from "../../enrichment/catalog";
import { daysBetween, nextCursor, paginate, patientCode, readServable, type HistoryRepo } from "../protected-history";

const MAX_MEASUREMENTS = 100;
const REVIEW = { unverified: "nao_verificado", verified: "verificado" } as const;
const ORIGIN = { calculation: "calculado", "text-extraction": "extraido_do_texto" } as const;

export const listMeasurementsShape = {
  paciente: patientCode,
  tipos: z
    .array(z.enum(MEASUREMENT_KINDS as [MeasurementKind, ...MeasurementKind[]]))
    .min(1)
    .optional()
    .describe("Só estes tipos, por exemplo blood_pressure, body_weight, hba1c, ldl_cholesterol. Sem este campo vêm todos."),
  ultimos_dias: z.number().int().min(0).max(36_500).optional().describe("Só medidas até este número de dias antes da nota mais recente."),
  revisao: z.enum(["verificado", "nao_verificado"]).optional().describe("Sem este campo vêm as conferidas e as não conferidas."),
  limite: z.number().int().min(1).max(MAX_MEASUREMENTS).default(50).describe("Medidas por página (1 a 100)."),
  cursor: nextCursor,
};

export const LIST_MEASUREMENTS_DESCRIPTION =
  "Lista medidas e exames laboratoriais de um paciente pelo código temporário (`paciente`), do mais recente para o mais " +
  "antigo: pressão, peso, altura, IMC, frequências, saturação, circunferências, temperatura, glicemia capilar e exames de " +
  "sangue. Os valores foram lidos automaticamente do texto das notas (`extraido_do_texto`) ou calculados a partir deles " +
  "(`calculado`). `revisao` diz se um profissional conferiu a leitura; `nao_verificado` pode estar errado: ao citar um " +
  "valor assim, diga que não foi conferido. `dias_antes_da_nota_mais_recente` usa a mesma referência de `listar_registros`; " +
  "a data real não é informada. `momento` é `consulta` ou `data_do_exame`. Medida que não aparece não quer dizer que não " +
  "foi feita: veja `avisos`.";

export type MeasurementsInput = {
  cursor?: string;
  limite: number;
  paciente: string;
  revisao?: "nao_verificado" | "verificado";
  tipos?: MeasurementKind[];
  ultimos_dias?: number;
};

export type MeasurementsResult = {
  avisos: string[];
  base_atualizada_em: string;
  cobertura: "completa" | "parcial";
  medidas: Array<{
    dias_antes_da_nota_mais_recente: number;
    momento: "consulta" | "data_do_exame";
    nome: string;
    origem: "calculado" | "extraido_do_texto";
    revisao: "nao_verificado" | "verificado";
    tipo: MeasurementKind;
    valores: Array<{ componente: string; unidade: string; valor: number }>;
  }>;
  paciente: { codigo: string };
  proximo_cursor: string | null;
};

const NOTICE =
  "Valores lidos do texto das notas por regras automáticas, sujeitos a erro. Os marcados como nao_verificado não foram conferidos por ninguém.";

export async function listMeasurements(input: MeasurementsInput, deps: { history: HistoryRepo; now: Date }): Promise<MeasurementsResult> {
  const { generation, history } = await readServable(deps.history, input.paciente, deps.now);
  const reference = history.notes[0]?.day ?? history.measurements[0]?.day;
  const listed = history.measurements.filter(
    (item) =>
      (!input.tipos || input.tipos.includes(item.kind)) &&
      (!input.revisao || REVIEW[item.reviewState] === input.revisao) &&
      (input.ultimos_dias === undefined || daysBetween(reference!, item.day) <= input.ultimos_dias),
  );
  const { next, page } = paginate(listed, input.limite, input.cursor, [
    generation.id, input.paciente, input.tipos ? [...new Set(input.tipos)].sort() : null, input.revisao ?? null, input.ultimos_dias ?? null,
  ]);
  const gaps: Array<[number, string]> = [
    [Math.max(0, history.currentNotes - history.notes.length), "Notas recentes, corrigidas ou não protegidas, cujas medidas podem faltar aqui"],
    [history.unreadNotes, "Notas que ainda não foram lidas em busca de medidas"],
    [Math.max(0, history.publishedMeasurements - history.measurements.length), "Medidas retiradas depois da última carga, porque foram rejeitadas ou a nota mudou"],
  ];
  const missing = gaps.filter(([count]) => count > 0);
  return {
    avisos: [NOTICE, ...missing.map(([count, text]) => `${text}: ${count}.`)],
    base_atualizada_em: generation.at.toISOString(),
    cobertura: missing.length ? "parcial" : "completa",
    medidas: page.map((item) => {
      const archetype = archetypeOf(item.kind);
      return {
        dias_antes_da_nota_mais_recente: daysBetween(reference!, item.day),
        momento: item.timeBasis === "document-date" ? "data_do_exame" : "consulta",
        nome: archetype.label,
        origem: ORIGIN[item.origin],
        revisao: REVIEW[item.reviewState],
        tipo: item.kind,
        valores: archetype.values.flatMap((node) =>
          item.values
            .filter((value) => value.component === node.component)
            // a calculation is stored in full precision, which would read as exactness
            .map(({ unit, value }) => ({ componente: node.label, unidade: unit, valor: item.origin === "calculation" ? Math.round(value * 10) / 10 : value })),
        ),
      };
    }),
    paciente: { codigo: input.paciente },
    proximo_cursor: next,
  };
}
