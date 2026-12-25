/**
 * What the MCP tools share: the shape of a protected history, whether it may be served at all, and paging. Dates in it
 * were moved; they are only used for distances and never leave.
 */
import { createHash } from "node:crypto";

import { z } from "zod";

import type { MeasurementKind } from "../enrichment/catalog";
import { AGENT_REFERENCE_PATTERN } from "../privacy/agent-reference";
import { PRIVACY_POLICY_VERSION } from "../privacy/protect";
import { ToolInputError } from "./shared";

/** Two missed nights (see `check` in scripts/omop-nightly.sh). Older than that, the load is not served. */
export const STALE_AFTER_HOURS = 50;

export type ProtectedNote = {
  /** The moved date, `YYYY-MM-DD`. */
  day: string;
  id: number;
  kind: "narrativa" | "soap";
  /** Where each section is inside `text`, in UTF-16 units. */
  sections: Array<{ end: number; start: number; type: "A" | "N" | "O" | "P" | "S" }>;
  text: string;
};

/** One event: a pressure has two values. */
export type ProtectedMeasurement = {
  /** The moved date, `YYYY-MM-DD`. */
  day: string;
  id: number;
  kind: MeasurementKind;
  origin: "calculation" | "text-extraction";
  reviewState: "unverified" | "verified";
  timeBasis: "document-date" | "encounter";
  values: Array<{ component: string; unit: string; value: number }>;
};

export type ProtectedHistory = {
  birthYear: number | null;
  /** Notes in force in the record now, published or not. */
  currentNotes: number;
  gender: string | null;
  generation: { at: Date; id: string; policyVersion: string | null } | null;
  /** Newest first. Without the ones withdrawn since the load. */
  measurements: ProtectedMeasurement[];
  /** Newest first. */
  notes: ProtectedNote[];
  published: boolean;
  /** Events in the load, the withdrawn ones included. */
  publishedMeasurements: number;
  registrationChanged: boolean;
  /** SOAP notes that were never read for measurements. */
  unreadNotes: number;
};

/** Null when the code is unknown or expired. Throws when the protected base cannot be read. */
export type HistoryRepo = { read: (reference: string) => Promise<ProtectedHistory | null> };

export const patientCode = z
  .string()
  .regex(new RegExp(`^${AGENT_REFERENCE_PATTERN}$`))
  .describe("Código do paciente recebido no pedido, por exemplo @R7KQ2M9XHTB.");
export const nextCursor = z.string().min(1).max(400).optional().describe("`proximo_cursor` da página anterior, para continuar.");

const NOT_EMPTY = "Isto não quer dizer que o paciente não tenha registros.";

/** The history of a code with the load it came from, or a refusal that says why it cannot be served. */
export async function readServable(repo: HistoryRepo, code: string, now: Date) {
  const history = await repo.read(code);
  if (!history) {
    throw new ToolInputError("Código de paciente desconhecido ou vencido. Peça um novo a quem fez o pedido.");
  }
  const { generation } = history;
  if (!generation || generation.policyVersion !== PRIVACY_POLICY_VERSION || now.getTime() - generation.at.getTime() > STALE_AFTER_HOURS * 3_600_000) {
    throw new ToolInputError(`Histórico protegido indisponível: a base está desatualizada. ${NOT_EMPTY}`);
  }
  if (history.registrationChanged) {
    throw new ToolInputError(`Histórico protegido indisponível: o cadastro deste paciente mudou depois da última carga. ${NOT_EMPTY}`);
  }
  if (!history.published && history.currentNotes > 0) {
    throw new ToolInputError(`Histórico protegido indisponível: as notas deste paciente ainda não foram processadas. ${NOT_EMPTY}`);
  }
  return { generation, history };
}

const DAY_MS = 86_400_000;
export const daysBetween = (later: string, earlier: string) => Math.round((Date.parse(later) - Date.parse(earlier)) / DAY_MS);

const cursorSchema = z.object({ n: z.number().int().positive(), s: z.string().length(24) });

/**
 * One page of `items`. The cursor is tied to `scope` (the load, the patient and the filters) and holds an opaque id,
 * never a date; if the list is no longer the same, it is refused.
 */
export function paginate<T extends { id: number }>(items: readonly T[], limit: number, cursor: string | undefined, scope: readonly unknown[]) {
  const seal = createHash("sha256").update(JSON.stringify(scope)).digest("hex").slice(0, 24);
  let from = 0;
  if (cursor) {
    let parsed: z.infer<typeof cursorSchema>;
    try {
      parsed = cursorSchema.parse(JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")));
    } catch {
      throw new ToolInputError("`cursor` inválido: use o `proximo_cursor` devolvido pela chamada anterior.");
    }
    const index = items.findIndex((item) => item.id === parsed.n);
    if (parsed.s !== seal || index === -1) {
      throw new ToolInputError("A lista mudou desde a página anterior. Recomece sem `cursor`.");
    }
    from = index + 1;
  }
  const page = items.slice(from, from + limit);
  const last = page.at(-1);
  const next = last && from + page.length < items.length ? Buffer.from(JSON.stringify({ n: last.id, s: seal })).toString("base64url") : null;
  return { next, page };
}
