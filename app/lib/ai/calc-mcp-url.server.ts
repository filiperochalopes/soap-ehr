/**
 * Endereço do servidor MCP das calculadoras. É o serviço de produção: o host "beta" antigo deixou de
 * responder em /mcp (404), o que fazia as calculadoras falharem em qualquer instalação que não
 * definisse MCP_CALC_URL. Para um servidor local, defina MCP_CALC_URL.
 */
export const DEFAULT_CALC_MCP_URL = "https://calc.filipelopes.med.br/mcp";

export function getCalcMcpUrl(): string {
  return process.env.MCP_CALC_URL?.trim() || DEFAULT_CALC_MCP_URL;
}
