import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_CALC_MCP_URL, getCalcMcpUrl } from "./calc-mcp-url.server";

function withEnv(value: string | undefined, run: () => void) {
  const previous = process.env.MCP_CALC_URL;
  if (value === undefined) {
    delete process.env.MCP_CALC_URL;
  } else {
    process.env.MCP_CALC_URL = value;
  }

  try {
    run();
  } finally {
    if (previous === undefined) {
      delete process.env.MCP_CALC_URL;
    } else {
      process.env.MCP_CALC_URL = previous;
    }
  }
}

test("the default points at the production calculator over https, not the retired beta host", () => {
  assert.equal(DEFAULT_CALC_MCP_URL, "https://calc.filipelopes.med.br/mcp");
  assert.ok(!DEFAULT_CALC_MCP_URL.includes("beta."));
});

test("without MCP_CALC_URL the default is used", () => {
  withEnv(undefined, () => assert.equal(getCalcMcpUrl(), DEFAULT_CALC_MCP_URL));
});

test("a blank MCP_CALC_URL (compose passes an empty value) also falls back to the default", () => {
  withEnv("", () => assert.equal(getCalcMcpUrl(), DEFAULT_CALC_MCP_URL));
  withEnv("   ", () => assert.equal(getCalcMcpUrl(), DEFAULT_CALC_MCP_URL));
});

test("a configured MCP_CALC_URL wins, without the surrounding spaces", () => {
  withEnv("  http://localhost:8765/mcp ", () => assert.equal(getCalcMcpUrl(), "http://localhost:8765/mcp"));
});
