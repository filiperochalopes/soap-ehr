/**
 * Shared harness for the LLM and calculator contract tests: no socket is opened. `fetch` is
 * replaced by a router that answers the Anthropic Messages API from a script, and serves the
 * calculator MCP with the real SDK server over the Web-standard transport (the same one `/mcp` uses).
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";

export const CALC_URL = "http://calc.test/mcp";
export const ANTHROPIC_URL = "http://anthropic.test";

export type AnthropicRequest = {
  max_tokens?: number;
  messages: Array<{ content: unknown; role: string }>;
  model?: string;
  system?: unknown;
  tools?: Array<{ description?: string; name: string }>;
};

/** What the scripted "model" answers: plain text, a tool call, or an HTTP failure. */
export type ModelReply =
  | { text: string }
  | { toolCall: { input: Record<string, unknown>; name: string } }
  | { status: number };

export type FakeNetwork = {
  anthropic: AnthropicRequest[];
  calcToolCalls: Array<{ args: Record<string, unknown>; name: string }>;
  restore: () => void;
};

let messageCounter = 0;

function anthropicMessage(content: unknown[], stopReason: string) {
  return {
    content,
    id: `msg_test_${++messageCounter}`, // unique: the agent graph merges messages that share an id
    model: "claude-test",
    role: "assistant",
    stop_reason: stopReason,
    stop_sequence: null,
    type: "message",
    usage: { input_tokens: 1, output_tokens: 1 },
  };
}

function modelAnswer(reply: ModelReply, request: AnthropicRequest) {
  if ("status" in reply) {
    return Response.json({ error: { message: "scripted failure", type: "api_error" }, type: "error" }, { status: reply.status });
  }
  if ("text" in reply) {
    return Response.json(anthropicMessage([{ text: reply.text, type: "text" }], "end_turn"));
  }
  const exposed = request.tools?.find((tool) => tool.name === reply.toolCall.name || tool.name.endsWith(`__${reply.toolCall.name}`));
  return Response.json(
    anthropicMessage(
      [{ id: "toolu_test", input: reply.toolCall.input, name: exposed?.name ?? reply.toolCall.name, type: "tool_use" }],
      "tool_use",
    ),
  );
}

/** A calculator MCP with the `imc`, `ajuste_estatina` and Brazilian risk tools; `calls` records what the agent sent it. */
async function calcServer(request: Request, calls: FakeNetwork["calcToolCalls"]) {
  const server = new McpServer({ name: "calc-fake", version: "1.0.0" });
  server.registerTool(
    "imc",
    {
      description: "Calcula o IMC.",
      inputSchema: { altura_m: z.number(), peso_kg: z.number() },
      title: "Índice de massa corporal",
    },
    async (args) => {
      calls.push({ args, name: "imc" });
      const imc = Math.round((args.peso_kg / args.altura_m ** 2) * 10) / 10;
      return { content: [{ text: JSON.stringify({ categoria: "sobrepeso", imc }), type: "text" as const }] };
    },
  );
  server.registerTool(
    "ajuste_estatina",
    {
      description: "Ajuste de estatina.",
      inputSchema: { categoria_risco: z.string(), ldl_mg_dl: z.number(), medicacoes: z.array(z.record(z.string(), z.unknown())) },
      title: "Ajuste de estatina",
    },
    async (args) => {
      calls.push({ args, name: "ajuste_estatina" });
      const text = JSON.stringify({
        human_readable: "**🔴 Precisa de ajuste**",
        resultado: { categoria_risco: args.categoria_risco },
        status: "ok",
      });
      return { content: [{ text, type: "text" as const }] };
    },
  );
  server.registerTool(
    "diretriz_br_dislipidemia_2025_risco_cardiovascular",
    { description: "Risco cardiovascular.", inputSchema: { idade_anos: z.number().optional(), pas: z.number().optional() }, title: "Risco cardiovascular" },
    async (args) => {
      calls.push({ args, name: "diretriz_br_dislipidemia_2025_risco_cardiovascular" });
      // Same shapes as the real server: insufficient data comes back as an error with the payload in its text.
      const payload =
        args.pas === undefined
          ? { faltantes: [{ key: "pas", label: "PAS" }, { key: "ct", label: "Colesterol total" }], resultado: { inputs_used: { ldl_mg_dl: null }, risk_category: null }, status: "insufficient_data" }
          : {
              avisos: [],
              faltantes: [],
              resultado: {
                direct_classifiers_present: [{ label: "Doença aterosclerótica significativa" }],
                inputs_used: { age: args.idade_anos ?? 62, ldl_mg_dl: 90, sbp_mmhg: args.pas, sex: "male" },
                prevent: { can_calculate: true, risks_10y_percent: { total_cvd: 18.1 }, risks_30y_percent: { total_cvd: 48 } },
                risk_category: "muito_alto",
              },
              status: "ok",
            };
      return { content: [{ text: JSON.stringify(payload), type: "text" as const }], isError: payload.status !== "ok" };
    },
  );
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true, sessionIdGenerator: undefined });
  try {
    await server.connect(transport);
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
}

type Options = {
  /** `false` makes the calculator unreachable, as a stopped service would be. */
  calcUp?: boolean;
  /** One reply per call the code under test makes to the model, in order. */
  replies: ModelReply[];
};

/** Installs the fake network and the env that points the clients at it. Always call `restore()`. */
export function installFakeNetwork({ calcUp = true, replies }: Options): FakeNetwork {
  const originalFetch = globalThis.fetch;
  const envNames = ["ANTHROPIC_BASE_URL", "MCP_CALC_URL", "LLM_PROVIDER", "LLM_TOKEN", "LLM_MODEL"] as const;
  const originalEnv = envNames.map((name) => [name, process.env[name]] as const);
  const network: FakeNetwork = {
    anthropic: [],
    calcToolCalls: [],
    restore: () => {
      globalThis.fetch = originalFetch;
      for (const [name, value] of originalEnv) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    },
  };
  delete process.env.LLM_MODEL;

  process.env.ANTHROPIC_BASE_URL = ANTHROPIC_URL;
  process.env.MCP_CALC_URL = CALC_URL;
  process.env.LLM_PROVIDER = "anthropic";
  process.env.LLM_TOKEN = "test-token-not-a-secret";

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input as RequestInfo, init);
    if (request.url.startsWith(ANTHROPIC_URL)) {
      const body = (await request.json()) as AnthropicRequest;
      network.anthropic.push(body);
      const reply = replies[network.anthropic.length - 1];
      if (!reply) {
        throw new Error("the code under test called the model more often than the script allows");
      }
      return modelAnswer(reply, body);
    }
    if (request.url.startsWith(CALC_URL)) {
      if (!calcUp) {
        throw new TypeError("fetch failed");
      }
      return calcServer(request, network.calcToolCalls);
    }
    throw new Error(`unexpected outbound request to ${new URL(request.url).host}`);
  }) as typeof fetch;

  return network;
}
