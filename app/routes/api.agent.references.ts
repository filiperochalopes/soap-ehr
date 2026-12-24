import { handleAgentReferencesRequest, type AgentReferenceDeps } from "~/lib/agent-references.server";
import { writeAuditLog } from "~/lib/audit.server";
import { requireApiScope } from "~/lib/auth.server";
import { prisma } from "~/lib/prisma.server";
import { getUiTimeZone } from "~/lib/settings.server";

/** POST /api/agent/references: the patients of a day as temporary codes (see docs/mcp.md). Needs a `report` token. */
const deps: AgentReferenceDeps = {
  audit: async ({ patients, tokenId, userId }) => {
    await writeAuditLog(prisma, { action: "agent.references", category: "agent", metadata: { patients, tokenId }, userId });
  },
  authenticate: (request) => requireApiScope(request, "report"),
  timeZone: getUiTimeZone,
};

export async function action({ request }: { request: Request }) {
  return handleAgentReferencesRequest(request, deps);
}

export async function loader({ request }: { request: Request }) {
  return handleAgentReferencesRequest(request, deps);
}
