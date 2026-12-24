import { writeAuditLog } from "~/lib/audit.server";
import { requireApiScope } from "~/lib/auth.server";
import { env } from "~/lib/env.server";
import { handleMcpRequest, type McpRequestDeps } from "~/lib/mcp/handler.server";
import { createHistoryRepo } from "~/lib/mcp/history.server";
import { prisma } from "~/lib/prisma.server";

/**
 * POST /mcp: the read-only, de-identified MCP server for external agents (see docs/mcp.md).
 * Only a token with the `agent` scope gets in; `full` does not. The rules live in
 * `handleMcpRequest`; this file only wires the real auth, the restricted database and the audit log. The audit resolves
 * the code to the patient on the server, so the record shows whose history was read; the agent never sees that.
 */
const deps: McpRequestDeps = {
  authenticate: (request) => requireApiScope(request, "agent"),
  history: createHistoryRepo(env.MCP_DATABASE_URL),
  audit: async ({ durationMs, reference, results, tokenId, tool, userId }) => {
    if (env.API_DRY_RUN) {
      return;
    }

    const patientId = (await prisma.agentReference.findUnique({ where: { code: reference } }))?.patientId;
    await writeAuditLog(prisma, {
      action: `mcp.tool.${tool}`,
      category: "mcp",
      entityId: patientId === undefined ? null : String(patientId),
      entityType: patientId === undefined ? null : "Patient",
      metadata: { durationMs, results, tokenId },
      userId,
    });
  },
};

export async function loader({ request }: { request: Request }) {
  return handleMcpRequest(request, deps);
}

export async function action({ request }: { request: Request }) {
  return handleMcpRequest(request, deps);
}
