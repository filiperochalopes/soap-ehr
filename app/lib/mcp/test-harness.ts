/** Shared harness for the MCP tests: a real MCP client talking to `handleMcpRequest` in-process. */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import { handleMcpRequest, type McpRequestDeps } from "./handler.server";

export async function connect(deps: McpRequestDeps, token: string) {
  const transport = new StreamableHTTPClientTransport(new URL("http://ehr.test/mcp"), {
    fetch: (url, init) => handleMcpRequest(new Request(url, init), deps),
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  const client = new Client({ name: "test", version: "0" });
  await client.connect(transport);
  return client;
}

/** Calls a tool and returns the raw text plus the parsed JSON (null when the tool reported an error). */
export async function callTool<T = unknown>(client: Client, name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args });
  const text = (result.content as Array<{ type: string; text: string }>)[0]?.text ?? "";
  return { isError: Boolean(result.isError), text, data: result.isError ? null : (JSON.parse(text) as T) };
}

/** True when the call is refused, whether as a tool error or as a protocol error. */
export async function fails(client: Client, name: string, args: Record<string, unknown>) {
  try {
    return (await callTool(client, name, args)).isError;
  } catch {
    return true;
  }
}
