import { HumanMessage, SystemMessage, isToolMessage } from "@langchain/core/messages";
import { MultiServerMCPClient } from "@langchain/mcp-adapters";
import { createReactAgent } from "@langchain/langgraph/prebuilt";

import { getCalcMcpUrl } from "~/lib/ai/calc-mcp-url.server";
import { getDefaultChatModel } from "~/lib/ai/provider.server";
import { describeMedications, isStatinTool, statinReport } from "~/lib/medications/adjustment";
import type { DetectedMedication } from "~/lib/medications/detect";

export type ToolCallResult = {
  toolName: string;
  toolCallId: string;
  raw: unknown;
};

export type AgentResult = {
  narrative: string;
  toolResults: ToolCallResult[];
};

const IMC_TOOL_GUIDANCE = `
## Orientações específicas — IMC

Após o cálculo, **sempre** informe o peso-alvo correspondente, usando os campos retornados pela tool:

- **Adulto** (\`criterio_classificacao: adulto_who\`) — use \`pesos_por_imc\`:
  - \`imc_18_5\` = limite inferior da eutrofia
  - \`imc_24_9\` = limite superior da eutrofia
  - \`imc_29_9\` = limite superior do sobrepeso (início da obesidade)
- **Pediátrico** (\`who_bmi_for_age_0_5_anos\` ou \`who_2007_bmi_for_age_5_19_anos\`) — use \`pesos_por_z_score\`:
  - \`z_score_neg_1\` = limite inferior da eutrofia (z = -1)
  - \`z_score_1\` = limite superior da eutrofia (z = +1)

## Formato de saída — IMC (sobrescreve o formato geral)

A resposta deve conter **exclusivamente** uma tabela Markdown Aspecto/Resultado. **Sem** título, **sem** seções "Interpretação clínica", "Fatores agravantes", "Achados laboratoriais", **sem** texto antes ou depois da tabela.

Linhas obrigatórias da tabela:
- IMC (valor numérico)
- Categoria
- Critério de classificação
- Z-Score (apenas se pediátrico)

Linha(s) de peso-alvo — **somente se a categoria não for eutrofia**:
- **Baixo peso**: adicione "Peso-alvo (eutrofia)" com o valor do limite inferior (\`imc_18_5\` em adulto, \`z_score_neg_1\` em pediátrico) e indique entre parênteses quantos kg precisam ser **ganhos**.
- **Sobrepeso**: adicione "Peso-alvo (eutrofia)" com o limite superior (\`imc_24_9\` em adulto, \`z_score_1\` em pediátrico) e os kg a **perder**.
- **Obesidade** (adulto): adicione **duas** linhas — "Peso-alvo (sair da obesidade)" usando \`imc_29_9\` e "Peso-alvo (eutrofia)" usando \`imc_24_9\`, ambas com os kg a perder.
- **Eutrofia**: **não** inclua linha de peso-alvo.
`.trim();

const PREVENT_TOOL_GUIDANCE = `
## Orientações específicas — risco cardiovascular (PREVENT e diretriz brasileira)

Use estas regras quando a tool calcular risco cardiovascular PREVENT/AHA ou estratificação cardiovascular baseada no PREVENT.

## Quando chamar a tool (sobrescreve as regras gerais)

- Chame a tool **sempre**, com os dados presentes no texto, antes de responder. Quem decide se os dados bastam é a tool, não você.
- Dado **complementar** ausente **não impede a chamada**. São complementares: Lp(a), PCR-us, CAC, placa carotídea, aneurisma de aorta abdominal, circunferência da cintura, história familiar de DCV prematura, histórico de DCV aterosclerótica manifesta, esteatose/MASLD, entre outros reclassificadores. Omita esses campos.
- Para dado complementar, "não informado" **não** significa "ausente": nunca o preencha com falso ou zero.
- Nos campos sim/não do PREVENT (\`anti_hipertensivo\`, \`estatinas\`, \`tabagismo\` e \`diabetes\`), **sempre envie o campo**: o PREVENT os exige, mesmo que o esquema da tool os mostre como opcionais. Use falso quando o texto não citar, conforme as inferências operacionais permitidas, e não pergunte por eles antes de chamar a tool.
- Nunca apresente tabela ou classificação sem o retorno da tool.
- Idade: envie \`idade_anos\` com a idade da linha "Paciente". **Nunca** envie \`data_nascimento\`: o texto não a traz, e uma data inventada muda o risco.
- Se a tool devolver erro, não repita a chamada com valores inventados nem estimados.

## Como ler o retorno da tool

- \`status: ok\`: apresente o resultado no formato abaixo. \`faltantes\` vazio significa que nenhum dado obrigatório falta.
- \`questions_for_anamnesis\`, \`questions_for_labs_or_imaging\` e \`assumptions\` são informações **complementares**: nunca impedem nem atrasam o resultado e só entram no último parágrafo.
- \`status: insufficient_data\` (pode chegar dentro de uma mensagem de erro da tool): faltam dados obrigatórios. Não é falha técnica. Use apenas a seção "Informações adicionais solicitadas", com uma pergunta objetiva para cada item de \`faltantes\`. Se \`faltantes\` vier vazio, explique o motivo a partir de \`avisos\` (por exemplo, idade fora da faixa de 30 a 79 anos do PREVENT) sem inventar perguntas.
- Qualquer outro erro (por exemplo, dados inválidos): diga em uma frase que o cálculo não foi realizado e o motivo retornado, sem estimar resultado.

## Formato de saída — risco cardiovascular (sobrescreve o formato geral)

A resposta deve ser curta e objetiva. Não use as seções gerais "Fatores agravantes identificados", "Achados laboratoriais relevantes" ou "Interpretação clínica".

Se o score foi calculado (\`status: ok\`), responda nesta ordem:

1. Uma tabela Markdown com estas colunas:

| Item | 5 anos | 10 anos | 30 anos | Observação |
|---|---:|---:|---:|---|

Linhas obrigatórias:
- **Risco PREVENT basal**: risco total de DCV calculado pela tool antes das variáveis modificadoras (\`prevent.risks_10y_percent\` e \`prevent.risks_30y_percent\`, campo \`total_cvd\`). Na observação, cite o modelo (\`prevent.model\`) e a categoria basal (\`prevent.br_base_category\`). Se a tool não retornar esse valor, use "Não retornado".
- **Variáveis modificadoras aplicadas**: liste somente os classificadores diretos (\`direct_classifiers_present\`) e os fatores agravantes (\`aggravating_factors_present\`) efetivamente presentes. Se nenhum, escreva "Nenhuma".
- **Risco cardiovascular final**: risco após variáveis modificadoras. As variáveis modificadoras alteram a categoria, não o percentual; se o percentual for igual ao basal, deixe isso explícito na observação.
- **Classificação final**: \`risk_category\`. Na observação, cite o racional em uma frase curta.

Regras para percentuais:
- Sempre que a tool retornar riscos em 5, 10 e 30 anos, mostre os três horizontes na tabela.
- Se algum horizonte não for retornado, escreva "Não retornado"; não estime.

2. Abaixo da tabela, escreva **um parágrafo curto** explicando por que essa é a classificação final e o que os percentuais representam. Evite narrativa longa.

3. Se a classificação final for diferente da categoria basal, escreva **uma frase curta** dizendo quais variáveis modificadoras mudaram o resultado. Se não mudou, omita essa frase.

4. Se houver itens em \`questions_for_anamnesis\` ou \`questions_for_labs_or_imaging\`, escreva **um segundo parágrafo curto** com as perguntas e os dados que poderiam melhorar a avaliação, priorizando os plausivelmente relevantes para esse paciente. Diga que a classificação considerou apenas os dados informados e pode mudar com eles. Use linguagem clínica direta, não nomes técnicos de variáveis.

Se a tool retornar \`insufficient_data\`, use apenas:

## Informações adicionais solicitadas

Liste perguntas objetivas para permitir o cálculo. Não apresente tabela nem classificação.
`.trim();

const STATIN_TOOL_GUIDANCE = `
## Orientações específicas — ajuste de estatina

- \`medicacoes\`: envie **somente** antilipêmicos **em uso atual pelo paciente**, com os nomes e as doses do bloco "Antilipêmicos reconhecidos pelo catálogo do prontuário", um item por princípio ativo. Nunca acrescente fármaco que não esteja no bloco.
- O bloco lista tudo o que foi citado, não o que está em uso. Deixe de fora o que foi suspenso, o que ainda será iniciado, o que é de outra pessoa ou alergia. Se a dose mudou, use a que está em uso quando o LDL-c foi colhido.
- A dose do bloco é por unidade. Ajuste \`dose_mg\` se o paciente toma mais ou menos de uma unidade por vez, e \`vezes_ao_dia\` pela posologia escrita. "Dose não identificada": procure a dose no texto; se não houver, envie nula.
- Envie \`medicacoes: []\` somente se o paciente não usa antilipêmico.
- \`categoria_risco\`: use exatamente a da linha "Categoria de risco cardiovascular", no início do texto, já definida pelo sistema. Ignore qualquer outro "risco" citado (queda, gestação, pé diabético) e nunca deduza outra categoria.
- \`ldl_mg_dl\`: o resultado de LDL-c mais recente, nunca uma meta. Valor sem unidade está em mg/dL: use-o, sem pedir confirmação.
- \`ldl_basal_mg_dl\` é **opcional**: envie só se o texto disser que o valor é de antes do tratamento. **Nunca** pergunte por ele nem deixe de chamar a tool por causa dele.
- Dose estranha ou não identificada não impede a chamada: quem avalia é a tool.
- O sistema mostra o relatório da própria tool. Depois de um retorno \`status: ok\`, responda apenas "Cálculo concluído."
`.trim();

function isPreventTool(toolName?: string, toolTitle?: string) {
  const text = `${toolName ?? ""} ${toolTitle ?? ""}`.toLowerCase();
  return (
    text.includes("prevent") ||
    text.includes("cardiovascular") ||
    text.includes("cardio") ||
    text.includes("ascvd")
  );
}

function isImcToolName(toolName?: string) {
  return toolName === "imc" || toolName?.endsWith("__imc") === true;
}

type MissingDataInstructions = { rule: string; format: string };

const DEFAULT_MISSING_DATA: MissingDataInstructions = {
  rule: `- Se faltar campo **obrigatório** para calcular: **não chame a tool**; responda apenas com a seção "Informações adicionais solicitadas".`,
  format: `### Se faltar dados obrigatórios:

## Informações adicionais solicitadas

Liste perguntas clínicas objetivas para completar o cálculo. Não use nomes de variáveis técnicas (e.g. \`peso_kg\`) — use linguagem clínica direta:
- "Qual o peso atual do paciente em kg?"
- "Qual o valor de pressão arterial sistólica?"`,
};

const CARDIOVASCULAR_MISSING_DATA: MissingDataInstructions = {
  rule: `- **Sempre** chame a tool com os dados disponíveis, mesmo incompletos: ela informa se faltam dados obrigatórios. Dado complementar ausente não impede o cálculo.`,
  format: `### Se a tool retornar dados insuficientes (\`insufficient_data\`):

## Informações adicionais solicitadas

Liste perguntas clínicas objetivas apenas para os itens retornados pela tool como faltantes. Não use nomes de variáveis técnicas (e.g. \`peso_kg\`) — use linguagem clínica direta:
- "Qual o peso atual do paciente em kg?"
- "Qual o valor de pressão arterial sistólica?"`,
};

const STATIN_MISSING_DATA: MissingDataInstructions = {
  rule: `- **Sempre** chame a tool. Única exceção: o resultado de LDL-c não está escrito no texto. Nenhum outro dado ausente, duvidoso ou opcional impede a chamada.`,
  format: `### Se o resultado de LDL-c não estiver escrito:

Responda somente com esta seção:

## Informações adicionais solicitadas

- Resultado de LDL-c mais recente.`,
};

function buildBasePrompt(missing: MissingDataInstructions) {
  return `Você é um assistente clínico de suporte à estratificação de risco.

## Regras obrigatórias

- **Nunca** emita recomendações terapêuticas, condutas ou prescrições.
- **Nunca** invente ou estime valores clínicos não mencionados no texto do paciente.
- Sua função é **extrair os dados presentes no texto, chamar a tool indicada e interpretar o resultado**.
- Omita campos opcionais ausentes — não os invente.
${missing.rule}

## Inferências operacionais permitidas para inputs booleanos

- Para campos obrigatórios de resposta **sim/não**, quando a informação não estiver citada no SOAP, histórico, problemas, medicações ou exames, considere **não/falso** em vez de solicitar confirmação.
- Se a pergunta for sobre uso atual de medicação ou classe medicamentosa (ex.: estatina) e ela não aparecer na lista de medicações em uso nem no texto clínico, preencha como **não/falso**.
- Para diabetes mellitus, se não houver diagnóstico explícito, mas houver HbA1c **>= 6,5%**, use diabetes **sim/verdadeiro** para fins do cálculo e informe na interpretação que esse preenchimento foi inferido pelo valor de HbA1c.
- Não use essas regras para inventar valores numéricos, datas, medidas antropométricas, pressão arterial ou exames laboratoriais ausentes.

## Formato da resposta (markdown GFM, em português)

### Se o score foi calculado:

**Tabela Aspecto / Resultado** — uma linha por métrica principal:

| Aspecto | Resultado |
|---|---|
| ... | ... |

**Fatores agravantes identificados** (se presentes — bullet points em negrito + descrição).

**Achados laboratoriais relevantes** (se presentes — bullet points).

**Interpretação clínica** — 2-3 frases sobre o significado do resultado. Sem recomendações.

---

${missing.format}`.trim();
}

export function buildSystemPrompt(toolName?: string, toolTitle?: string) {
  if (isImcToolName(toolName)) {
    return `${buildBasePrompt(DEFAULT_MISSING_DATA)}\n\n${IMC_TOOL_GUIDANCE}`;
  }

  if (isStatinTool(toolName)) {
    return `${buildBasePrompt(STATIN_MISSING_DATA)}\n\n${STATIN_TOOL_GUIDANCE}`;
  }

  if (isPreventTool(toolName, toolTitle)) {
    return `${buildBasePrompt(CARDIOVASCULAR_MISSING_DATA)}\n\n${PREVENT_TOOL_GUIDANCE}`;
  }

  return buildBasePrompt(DEFAULT_MISSING_DATA);
}

export function buildUserMessage(
  toolName: string,
  toolTitle: string,
  soapText: string,
  medications?: readonly DetectedMedication[],
  quiet = false,
) {
  const detected = medications ?? (isStatinTool(toolName) ? [] : null);
  const extraction = isStatinTool(toolName)
    ? `Se o LDL-c estiver escrito no texto, chame a tool agora, sem perguntar mais nada. Se não estiver, peça somente ele.`
    : !isImcToolName(toolName) && isPreventTool(toolName, toolTitle)
      ? `Extraia do texto os valores disponíveis e chame a tool sempre, mesmo que parte dos dados esteja ausente: a tool informa o que falta. Omita o que não estiver no texto; nunca invente valores. Exceção: envie sempre \`anti_hipertensivo\`, \`estatinas\`, \`tabagismo\` e \`diabetes\`, com falso quando o texto não os citar.`
      : `Extraia do texto os valores necessários e chame a tool. Se faltarem dados obrigatórios, não chame a tool — responda com "Informações adicionais solicitadas" listando o que precisa ser perguntado ao médico.`;

  return `Por favor, calcule **${toolTitle}** usando a tool \`${toolName}\` com base no SOAP clínico anonimizado abaixo.

${extraction}${quiet ? " O sistema monta o relatório: depois de um retorno \`status: ok\`, responda apenas \"Cálculo concluído.\", sem tabela nem interpretação." : ""}

${detected ? `${describeMedications(detected)}\n\n` : ""}---

${soapText}`;
}

const KNOWN_TOOL_STATUSES = new Set(["ok", "insufficient_data", "not_applicable", "error"]);

export type ToolResultSummary = {
  tool: string;
  status: string;
  missing: number | null;
  warnings: number | null;
};

/** Parses a tool payload that may arrive as an object, as JSON text or wrapped in an error message. */
export function parseToolPayload(raw: unknown): Record<string, unknown> | null {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw !== "string") return null;

  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(raw.slice(start, end + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Reduces a tool result to its status and counts so logs never carry clinical content. */
export function summarizeToolResult(result: ToolCallResult): ToolResultSummary {
  const payload = parseToolPayload(result.raw);
  const status = typeof payload?.status === "string" ? payload.status : null;
  const count = (value: unknown) => (Array.isArray(value) ? value.length : null);

  return {
    tool: result.toolName,
    status: status
      ? KNOWN_TOOL_STATUSES.has(status)
        ? status
        : "other"
      : typeof result.raw === "string" && result.raw.startsWith("Error:")
        ? "tool_error"
        : "unparsed",
    missing: count(payload?.faltantes),
    warnings: count(payload?.avisos),
  };
}

export async function runSingleToolAgent(input: {
  toolName: string;
  toolTitle: string;
  soapText: string;
  /** Lipid-lowering drugs found in `soapText`; sent only for the statin adjustment. */
  medications?: readonly DetectedMedication[];
  /** The caller writes the report from the tool's data: the model's closing text is kept to one line. */
  quiet?: boolean;
  patientMeta: { ageLabel: string; sex: string };
}): Promise<AgentResult> {
  const model = getDefaultChatModel();
  if (!model) {
    throw new Error("LLM não configurado (LLM_TOKEN ausente)");
  }

  const client = new MultiServerMCPClient({
    mcpServers: {
      calc: { transport: "http", url: getCalcMcpUrl() },
    },
  });

  try {
    const allTools = await client.getTools();
    console.log("[mcp] available tool names:", allTools.map((t) => t.name));

    // LangChain prefixes tool names with the server key (e.g. "mcp__calc__imc").
    // Match by exact name or last "__"-delimited segment.
    const baseName = (n: string) => n.split("__").pop() ?? n;
    const tools = allTools.filter(
      (t) => t.name === input.toolName || baseName(t.name) === input.toolName,
    );
    if (!tools.length) {
      throw new Error(`Tool "${input.toolName}" não encontrada no servidor MCP.`);
    }

    // Use the LangChain-prefixed tool name in the user message so the LLM
    // references the exact function it has available.
    const exposedToolName = tools[0].name;
    console.log("[mcp] running agent with tool:", exposedToolName);

    const agent = createReactAgent({ llm: model, tools });

    const result = await agent.invoke({
      messages: [
        new SystemMessage(buildSystemPrompt(exposedToolName, input.toolTitle)),
        new HumanMessage(buildUserMessage(exposedToolName, input.toolTitle, input.soapText, input.medications, input.quiet)),
      ],
    });

    console.log(
      "[mcp] agent messages:",
      result.messages.map((m) => ({
        type: m.getType?.() ?? m.constructor.name,
        name: (m as { name?: string }).name,
        toolCalls: (m as { tool_calls?: unknown[] }).tool_calls?.length ?? 0,
        contentLength: typeof m.content === "string" ? m.content.length : null,
      })),
    );

    const toolCalls = result.messages.reduce(
      (total, m) => total + ((m as { tool_calls?: unknown[] }).tool_calls?.length ?? 0),
      0,
    );

    const toolResults: ToolCallResult[] = result.messages
      .filter(isToolMessage)
      .map((msg) => {
        let raw: unknown = msg.content;
        if (typeof msg.content === "string") {
          try {
            raw = JSON.parse(msg.content);
          } catch {
            raw = msg.content;
          }
        }
        return { toolName: msg.name ?? "unknown", toolCallId: msg.tool_call_id, raw };
      });

    if (isStatinTool(input.toolName)) {
      const calls = result.messages.flatMap(
        (m) => (m as { tool_calls?: Array<{ name: string; args: Record<string, unknown> }> }).tool_calls ?? [],
      );
      const report = statinReport(calls, toolResults);
      if (report) {
        console.log("[mcp] tool calls:", toolCalls, "results:", toolResults.map(summarizeToolResult));
        return { narrative: report, toolResults };
      }
    }

    const last = result.messages[result.messages.length - 1];
    if (!last) {
      return { narrative: "", toolResults };
    }

    const narrative =
      typeof last.content === "string"
        ? last.content
        : last.content
            .map((part) =>
              typeof part === "string"
                ? part
                : "text" in part && typeof part.text === "string"
                  ? part.text
                  : "",
            )
            .join("\n")
            .trim();

    console.log("[mcp] narrative length:", narrative.length, "toolResults:", toolResults.length);
    console.log("[mcp] tool calls:", toolCalls, "results:", toolResults.map(summarizeToolResult));
    return { narrative, toolResults };
  } finally {
    await client.close();
  }
}
