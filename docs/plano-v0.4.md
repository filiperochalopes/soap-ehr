# soap-ehr 0.4 — OMOP desidentificado e medidas no histórico

**Plano de desenvolvimento · etapas 4 a 10 · base inspecionada: `8df83ba`.** Este é o roteiro vigente para a [0.4](roadmap.md#v04--enriquecimento-de-dados). Substitui a proposta de dois destinos analíticos e de confirmar antes de mostrar. Não é um relatório de implantação. Regras permanentes em [AGENTS.md](../AGENTS.md). Ao concluir cada etapa, registrar aqui revisão, evidência, restrições e próximo passo.

**Resultado esperado na consulta.** Uma medida válida extraída do Objetivo aparece no gráfico habitual assim que o enriquecimento termina, mesmo se ninguém a revisar. Um ponto com contorno fino e tracejado indica **não verificado**, não gravidade. Selecioná-lo mostra o valor ao lado do trecho exato no histórico lateral, sem sair da consulta. Fechar sem decidir é normal. Verificar tira o contorno; a informação **extraído do texto** permanece. Rejeitar retira o ponto incorreto e invalida resultados que dependiam dele. Nenhuma dessas ações reescreve a nota ou cria uma nova aferição.

## Mapa de entrega

| Etapa | Estado na base | Entrega verificável | Depende de |
| --- | --- | --- | --- |
| 1 | Feita para PA e peso | [Regras puras](../app/lib/enrichment/vitals.ts), não persistência; `c8e1a4e` | — |
| 2 | Serviço local construído | [Contrato NER](../ner/README.md), dois modelos, CPU; `f1c5df6`. Ainda sem consumidor no ETL | — |
| 3 | Laboratório separado | [Pesquisa semanal no Mac](labs/ner-03-laboratorio.md), evidências em `8df83ba`. Não recriar jobs nem torná-los pré-requisito | — |
| 4 | **Em andamento** · núcleo entregue em 20/12 (ver [registro](#registro-da-etapa-4)); faltam bloqueio do legado, revogação na transação, cadastro ampliado e avaliação independente | [OMOP único](#etapa-4) reconstruído e verificado em base sintética, antes de conceder leitura | 2 |
| 5 | **Em andamento** · orquestrador entregue em 21/12 e provado em Docker local (ver [registro](#registro-da-etapa-5)); faltam agendar, medir na CPU de destino e ligar o alerta, que exigem autorização | [Job noturno](#etapa-5) idempotente, sem NER residente por necessidade do MCP | 4 |
| 6 | Pendente | [MCP de leitura](#etapa-6) sobre notas protegidas, sem acesso clínico identificado | 4–5 |
| 7 | **Núcleo entregue** em 21/12 (ver [registro](#registro-da-etapa-7)); a ação na interface só liga com a 8 | [Contrato de revisão](#etapa-7) e decisões auditáveis, sem cadastro paralelo de medidas | Testado com observações sintéticas; ativar junto com 8 |
| 8 | Pendente | [openEHR e extração](#etapa-8) estruturados, processamento diário, histórico e IMC | 1, 7 |
| 9 | Pendente | [FHIR, OMOP e MCP](#etapa-9) projetam as mesmas medidas, origem e revisão | 4, 6, 7, 8 |
| 10 | Pendente | [Gráficos e conferência](#etapa-10) no histórico real da aplicação, testes de ponta a ponta | 7–9 |

As etapas são fatias de entrega, não sete implantações obrigatórias. Primeiro entregar notas protegidas sem esperar pelos sinais vitais. Na segunda parte atravessar o fluxo inteiro com PA e peso antes de replicá-lo para os demais tipos. Não disponibilizar um tipo sem sua sinalização e sua rastreabilidade. Cada nova fatia inclui testes, documentação e procedimento de reversão. O escopo deste documento não autoriza migration, carga real, acesso à VPS, publicação ou ativação de jobs.

## Contrato comum

### Onde cada informação vive

| Lugar | Responsabilidade | Não guardar nem fazer |
| --- | --- | --- |
| `public` · prontuário identificado | Composição original imutável por versão; composição de enriquecimento com observações estruturadas e sua procedência; decisões humanas protegidas | Outra tabela editável de valores, cópia de trecho ou promoção de extração a coleta manual |
| `soap_ehr_etl` · controle privado | `source_key_map`, `person_alias`, `etl_run`, `schema_version`, segredos de correspondência e deslocamentos protegidos | Texto ou decisões clínicas exclusivas; leitura por MCP ou pesquisa |
| `omop` · único destino analítico | CDM 5.4.2, notas protegidas, medidas, metadados mínimos reconstruíveis e visões de leitura | Texto identificado, agenda futura, dados para desfazer o mascaramento, segundo acervo `deid` ou `omop_deid` |
| FHIR R4 do aplicativo | Projeção clínica autorizada do prontuário, inclusive revisão e proveniência | Outro banco, acesso pelo token de agente, escrita de volta por essa projeção |
| MCP | Consultas limitadas às visões desidentificadas; informação de cobertura e atualização | SQL arbitrário, tabela própria, inferência síncrona ou recuperação de identidade |
| NER e Qwen | O job chama o NER interno em CPU; o Qwen pesquisa no Mac, sem alterar regras automaticamente | LLM no fluxo clínico, dependência do Mac na VPS ou conteúdo real em chat, Git, logs e telemetria |

**Teste de arquitetura:** em banco descartável, reconstruir `omop` mantendo o prontuário e o controle de correspondências. Conferir os mesmos eventos lógicos, componentes, revisões e exclusões. A interface clínica e o FHIR continuam funcionando sem OMOP. Perder a projeção não pode destruir nem mudar decisões humanas. Proteger e testar também o backup dos mapas: sem eles a continuidade dos pseudônimos e deslocamentos não é garantida.

### Uma medida, três dimensões

1. **Origem**, imutável: `text-extraction`, `calculation` ou, para dado nativo, `direct-entry`. Não inferir a origem pelo estado. Guardar separadamente eventual método clínico expresso na fonte. O extrator não é o aparelho nem o profissional que mediu.
2. **Revisão da transcrição**: `unverified` (sem decisão), `verified` ou `rejected`. Para dados nativos, `not-applicable`; para IMC, estado das entradas, sem fingir conferência direta. Ausência de metadados numa projeção é erro de contrato, nunca sinônimo de verificado.
3. **Vigência**: atual, substituída ou retirada. A revisão pertence à evidência daquela versão. Troca de fonte, exclusão, correção e fusão de paciente exigem reavaliar vigência e escopo. Não atribuir ao médico uma decisão sobre uma versão que ele não viu.

| Situação | Gráfico padrão | FHIR de medidas | OMOP e MCP após projeção válida |
| --- | --- | --- | --- |
| Extração vigente sem revisão | Ponto com contorno e legenda | `preliminary` + `text-extraction` + `unverified` | Incluída por padrão com ambos os atributos |
| Extração verificada | Mesmo ponto, sem contorno, origem visível | Mesmo ID, nova versão `final` + `text-extraction` + `verified` | Mesmos IDs e valores, novo estado |
| Extração rejeitada por erro | Sai da série e dos resumos | Retirada com sinal explícito ao consumidor, conforme etapa 9 | Indisponível de imediato nas visões; remover da carga física seguinte |
| Anterior substituída | Só histórico autorizado, não série ativa | Não listar como atual; sinalizar a substituição | Nunca somar as versões |
| IMC calculado | Explica os dois insumos; contorno se qualquer um for pendente | `derivedFrom` com peso e altura; situação calculada | Origem `calculation` e estado das entradas preservados |

**O que não é revisão:** validar o formato, identificar o paciente correto, ter conceito e unidade compatíveis, resolver a data e proteger a saída são condições técnicas. Não transformar falhas nesses pontos em `unverified`. Uma extração válida não expira por falta de revisão e o filtro opcional “só verificados” nunca é o inicial. O dado pendente não deve disparar sozinho alerta clínico, conduta, prescrição nem confirmação automática.

**Latência explícita:** o prontuário e o FHIR refletem uma decisão ao confirmar a transação. OMOP e MCP são uma fotografia do último lote publicado. Um valor novo pode esperar o lote; um valor retirado não pode continuar disponível. Nenhuma tela espera o NER. Informar última atualização, atraso e incompletude sem enumerar motivos sensíveis por paciente.

## Etapa 4

### Transformar o ETL já existente no único OMOP desidentificado

**Ponto de partida.** [ETL](../scripts/omop-etl.ts): `loadSourceSnapshot` lê hoje pacientes, profissionais, agendamentos e versões; `replaceAnalyticalSnapshot` substitui domínios em transação, mas `runEtl` verifica **depois** do commit. Há identificadores originais, nome/CRM, datas e prosa. [Transformação](../scripts/omop/transform.ts) concatena seções. [Controle](../omop/schema/soap-ehr-etl.sql) já mantém chaves e execuções. [Documentação vigente do código](omop.md). O legado é identificado até prova de reconstrução completa. Não abrir uma view sobre ele.

**4.1 · Congelar o contrato antes de transformar.**

- [ ] Criar massa sintética com notas SOAP e narrativas, duas ocorrências iguais, títulos livres, acentos, emoji, quebras de linha, nomes de terceiros, identificadores e datas sentinela, paciente unido a outro, cadastro incompleto, compromisso futuro e atendimento realizado. Testar que a saída antiga falha na política nova sem expor conteúdo nos erros.
- [ ] Preservar `pnpm omop:etl plan`, `run` e `verify`. `plan` prevê trabalho/contagens e valida pré-requisitos sem gravar nem invocar modelos. Propor `plan --dry-run` para ensaio completo em memória com o serviço interno, sem escritas; rejeitar flags desconhecidas. `run` transforma e publica; `verify` verifica a geração publicada sem reprocessar o texto identificado para o cliente. Não criar `deid:build`.
- [ ] Reduzir cada `select` ao necessário. Separar tipos de entrada identificada e saída protegida por construção: o escritor recebe apenas a saída permitida, nunca o objeto Prisma inteiro. Tratar exceções de banco, HTTP, validação e `etl_run.error_message` por códigos fixos; nada de SQL com parâmetros, texto, nome, corpo ou `error.message` bruto.

**4.2 · Cliente do NER e política no job.** Reutilizar [regras atuais](../app/lib/privacy/scrub.ts) e [plano de execução](labs/ner-02-execucao.md). O primeiro cliente é o ETL, não o MCP.

- [ ] Em `app/lib/privacy/`, transporte só no servidor, endereço fixo da rede interna e timeout limitado. `POST /v1/detect`: IDs efêmeros de lote, texto necessário, sem cadastro anexo, IDs clínicos, credenciais ou cookies. Respeitar 32 itens, 20 mil caracteres por item, 100 mil no total e 1 MB de corpo serializado. Não truncar. Se um item não couber e não houver divisão validada, bloqueá-lo por inteiro.
- [ ] Validar versão/revisão autorizada, bijeção de IDs, presença dos dois modelos por item, tipos, confiança quando disponível e limites UTF-16 `[start,end)`. Ordem de chegada não define correspondência. Chave ausente, texto parcial ou span inválido não são detecção vazia. Se não for possível identificar os afetados, invalidar o lote correspondente.
- [ ] Regras de formato, cadastro e modelos usam coordenadas do mesmo original; unir intervalos antes de substituir. Cadastro e identificadores têm precedência. Dúvida protege; exceção clínica contextual não desfaz outra proteção. Cobrir também títulos narrativos livres. Tratar datas pelo mesmo plano de privacidade. Manter apenas listas curtas justificadas; nada de liberar toda uma categoria por frequência ou posição.
- [ ] Fixar versão conjunta de política, léxico, pesos e transformadores. Cada exceção deve ter comentário com motivo, risco, contraexemplo, evidência agregada e teste negativo. Congelar regras antes do conjunto independente. Não promover hipóteses do laboratório automaticamente.

**4.3 · Transformar campos estruturados e texto.** O CDM não anonimiza dados por si; revisar também campos livres e combinações raras.[6][7]

| Destino | Regra de saída e teste |
| --- | --- |
| `PERSON` | Resolver fusões e rejeitar ciclos antes de alocar IDs opacos ou substitutos sem identidade de origem. Não reaproveitar a sequência do paciente. Sem cadastro nominal, iniciais, documentos, contatos, endereço ou data completa de nascimento. Derivar ano coerente com a política temporal; sem ano confiável, contabilizar inelegibilidade, não inventar. |
| `PROVIDER` | Omitir se dispensável; quando mantido, chave própria, sem nome, CRM ou código identificante, inclusive nos campos de origem. Nenhuma FK pendente. |
| `VISIT_OCCURRENCE` | Representar atendimento realizado, não a agenda completa. Usar estado concluído e vínculo clínico coerente; excluir futuros, cancelados e ausências. Nota sem atendimento elegível pode ter vínculo nulo. Não inventar visita para a extração. |
| `NOTE` | Uma nota por composição narrativa vigente, não uma por medida. Texto único, protegido antes da escrita. Títulos controlados ou mascarados. Guardar somente índices de seção reconstruíveis no texto **já transformado**, ordem, tipo e códigos seguros, em metadados locais por `note_id`. Sem JSON duplicando a nota. |
| `OBSERVATION_PERIOD` | Recalcular limites pelos eventos clínicos elegíveis, não pela agenda. Cobrir deslocamento e retirada de eventos extremos. |
| `MEASUREMENT` | Entra na etapa 9. Não reinterpretar prosa no ETL. Reservar chaves por evento e componente agora; não apagar domínios não gerenciados. |
| Transversal | Negar por padrão `*_source_value`, `value_source_value`, títulos e texto livre fora da lista permitida. Só códigos controlados quando necessários. Sem URL identificada, ID de origem, iniciais, identificador do revisor, hash de trecho ou offsets do original. |

- [ ] Datas: aplicar deslocamento privado estável por paciente a eventos e relações temporais, no fuso clínico, preservando intervalos e coerência nas viradas de ano. Mascarar datas identificadoras no texto, ou transformá-las de forma consistente se o formato for reconhecido. Testar anos bissextos, fusões e datas sem hora. Não devolver simultaneamente data deslocada, data real ou pistas que revelem o deslocamento. Na implantação, fixar e versionar a política de granularidade e quase-identificadores.
- [ ] Uma seção livre tem título e texto. Delimitar os segmentos por offsets no texto protegido final, não por divisão em linhas vazias. Propor `omop.x_note_section` com `note_id`, ordem, tipo e limites; declarar a unidade de índice. Se o recorte ocorre em JS, usar UTF-16; se ocorre em SQL, converter e testar os caracteres suplementares. Nunca tratar delimitador escrito pelo paciente como estrutura.
- [ ] Mapa privado: alocar IDs de pessoa, visita, profissional, nota e medida independentemente dos IDs originais. Migrar os mapas legados que preservavam identidade. Reusar `source_key_map` com chave de origem composta e limitada quando uma origem gerar vários componentes. O hash de invalidação inclui versão da fonte, cadastro relevante, fusões, política, transformador e versões dos modelos. Separar dependência de texto da de revisão: verificar uma medida não deve reinferir uma nota intacta.

**4.4 · Publicação, invalidação e reversão.**

- [ ] Bloquear o acesso dos papéis de leitura ao legado antes da primeira carga. Inventariar domínios, grants, backups, consumidores e chaves antigas. Manter [DDL oficial](../omop/schema/official/README.md) intacto; versionar SQL local aditivo consumido por [inicialização](../scripts/ensure-omop-schema.sh) tanto em instalação nova quanto existente. Não sobrescrever a versão de controle sem aplicar a migração. Ensaiar primeiro em cópia sintética da versão anterior.
- [ ] Para o volume inicial, manter a substituição transacional do conjunto gerenciado e reaproveitar somente transformações **já protegidas**, íntegras e de mesma política. Não criar cache de texto cru. Percorrer por lotes limitados; se o conjunto não couber no orçamento medido, usar staging temporário privado exclusivamente de saída protegida, limpo no fim. Não manter transação clínica aberta durante inferência.
- [ ] Definir geração publicada, política ativa e marca de invalidação por fonte/dependências. Na mesma transação de uma alteração sensível no prontuário, registrar revogação mínima local, sem rede ou chamada ao ETL. A visão autorizada exclui imediatamente a chave revogada, inclusive componentes e cálculos dependentes. Um controle privado de vigência pode ser consultado pelo proprietário restrito da visão, nunca concedido ao consumidor. Se a vigência não puder ser provada, suspender a leitura, não recorrer a `public`.
- [ ] Revalidar a geração de entrada na publicação para não ressuscitar uma linha invalidada enquanto o job rodava. Remover dependências antes das tabelas pai; repor em ordem inversa. Conferir contagens, relacionamentos, conteúdo **transformado**, seções, ausência de sentinelas, gerações e cobertura **antes de COMMIT**. Gravar o ponteiro de publicação e o sucesso atomicamente; após rollback gravar falha sanitizada em separado. `verify` distingue divergência da fotografia e alterações posteriores da fonte.
- [ ] Falha isolada de desidentificação: não publicar nenhuma seção daquela composição nem as medidas que dependem dela; remover versão anterior inválida e indicar cobertura parcial. Serviço indisponível em todo o lote, violação de privacidade ou de integridade: não promover, registrar falha e suspender conteúdo inseguro. Só a última geração comprovadamente segura, vigente e dentro da janela de atualização pode continuar disponível. Primeira falha sem geração válida = indisponível, não lista vazia.
- [ ] Sem perda silenciosa: conferir `elegíveis = publicados + bloqueados + pendentes por mudança concorrente` por domínio, separando inelegíveis. Persistir só métricas e metadados restritos de processamento. Rollback suspende as visões e retorna apenas à última política segura compatível; nunca reabre o legado identificado.

**Aceite 4:** PostgreSQL descartável novo e atualizado; `plan` e ensaio sem mutação; duas cargas idênticas preservam IDs e não multiplicam linhas; mudar o cadastro invalida notas afetadas; atualizar a política invalida a geração anterior; falha na última seção não publica as anteriores. Verificação forçada a falhar antes do commit não altera a geração visível. Nenhuma sentinela em tabelas liberadas, cursores, erros ou logs. Igualdade com texto bruto não é mais critério de sucesso.

### Registro da etapa 4

**Base:** `8df83ba` na branch `feat/v0.4-ner-service`, **sem commit** (árvore de trabalho). Execução de 20/12/2026, só em ambiente descartável: PostgreSQL 17 e o contêiner real do NER, ambos locais; nenhuma VPS, nenhum dado real, nenhuma migration em produção.

**Entregue (4.1, 4.2 e quase todo o 4.3 e o 4.4):**

- **Política `union-v1`** (`app/lib/privacy/protect.ts`): regras de formato, datas completas (`[DATA]`), cadastro e a **união** dos dois modelos, alargada a palavra inteira, ranges unidos nas coordenadas do original. Sem exceções clínicas ainda, de propósito: nenhuma hipótese do laboratório foi promovida.
- **Cliente do NER** (`app/lib/privacy/ner-client.server.ts`): só servidor, endereço de `NER_SERVICE_URL`, IDs efêmeros, lotes de 32/100 mil/1 MB, bloqueio por inteiro do texto que não cabe, validação estrita da resposta (bijeção de IDs, os dois modelos, UTF-16, confiança, versão e revisão `ef09d4a1c6d32337`), códigos fixos de falha, sem queda para "só regex".
- **ETL reescrito** (`scripts/omop/`): `plan`, `plan --dry-run`, `run`, `verify`; flags desconhecidas recusadas; `select` estreito; o escritor só recebe saída protegida; erros e `etl_run.error_message` só com códigos fixos; trava de um executor por banco; nenhuma transação aberta durante a inferência.
- **Saída:** `PERSON` sem nome, sem mês/dia e com ano do nascimento deslocado; `PROVIDER` omitido; `VISIT_OCCURRENCE` só `fulfilled`; uma `NOTE` por composição vigente, com título controlado, seções tipadas e `omop.x_note_section` em UTF-16; IDs opacos aleatórios; deslocamento privado de datas por pessoa (31 a 365 dias) no fuso do consultório; `OBSERVATION_PERIOD` dos eventos publicados.
- **Publicação:** troca transacional, verificação **antes do COMMIT** (contagens, vínculos, colunas que devem ficar vazias, seções cobrindo o texto, SHA-256 do conteúdo), sucesso gravado na mesma transação; reaproveitamento só de texto já protegido e de mesmo hash (conteúdo, cadastro, política, builds aceitos); nota legada ou danificada nunca é reaproveitada; falha de serviço em todo o lote não promove nada.
- **Esquema aditivo** `soap-ehr-etl` v2 (`person_date_shift`, `x_note_section`, colunas em `etl_run`), idempotente em instalação nova e existente; `ensure-omop-schema.sh` aceita `OMOP_SCHEMA_DIR`.

**Evidência (20/12/2026, sobre a árvore de trabalho):**

| Prova | Resultado |
| --- | --- |
| `pnpm run test`, modo padrão | 448 testes: 416 passam, 32 ignorados (opt-in), 0 falham |
| `pnpm run test`, com PostgreSQL 17 descartável e NER real | **448 passam, 0 ignorados** |
| `pnpm run typecheck`, `pnpm run build`, `docker compose config` | passam |
| Ponta a ponta, CLI real + Prisma + NER real, dados inventados | `plan`, `plan --dry-run`, `run`, `verify` passam; varredura de 43 linhas de `omop` e `soap_ehr_etl` sem nenhum nome, telefone, CPF, data real ou título (controle positivo presente); log do NER com 0 menções |
| Mutantes | 47 (política, cliente, datas) e 58 efetivos no ETL e no banco (2 entradas sem efeito foram descartadas), aplicados um a um. Os 17 sobreviventes reais da primeira rodada viraram testes e a rodada final terminou com **0 sobreviventes** |

Cada item do **Aceite 4** tem teste: base nova e atualizada (esquema aplicado duas vezes), `plan` e ensaio sem mutação, duas cargas idênticas, cadastro e hash invalidando só as notas afetadas, falha na última seção, verificação forçada a falhar antes do COMMIT, sentinelas fora de tabelas, erros e relatórios.

**Restrições e o que ainda falta na etapa 4:**

- Bloquear o acesso dos papéis de leitura ao legado, inventariar grants, backups e consumidores, e criar o papel de leitura: **não feito** (não há papéis no repositório hoje; é a porta de entrada da etapa 6).
- Revogação mínima **na mesma transação** de uma alteração sensível do prontuário: **não feita**. Hoje a retirada vale na próxima carga, não de imediato.
- Cadastro ampliado (iniciais com sobrenome, nome social, profissionais) e a avaliação independente de recall (>90% sintético, p95 na VPS): **não feitos**. O recall real da união é o do laboratório (74 de 77 no gabarito v1); nada novo foi medido.
- Política de datas e faixa do deslocamento (31 a 365 dias), ano de nascimento somente e `[DATA]` em vez de transformação consistente são **padrões conservadores pendentes de decisão** antes da implantação.
- Inativo e rascunho ficam fora do OMOP; paciente inativo some da próxima carga. Confirmar que "inativo" significa excluído do ponto de vista clínico.
- Staging temporário para volumes grandes: não necessário em ~400 composições; reavaliar se o orçamento medido estourar.
- Os caminhos que ainda chamam `scrubClinicalText` (MCP, plugins, exportação) **não foram migrados**: continuam só com regras e cadastro.

**Próximo passo:** etapa 5 (orquestrador noturno) é independente do restante e pode seguir; a etapa 6 (MCP) exige antes o papel de leitura, as visões restritas e a decisão sobre os clientes de `@P<id>`.

## Etapa 5

### Operar o job noturno sem manter infraestrutura ociosa

- [ ] Versionar um orquestrador no host, usando os serviços de [produção](../compose.yml) e [desenvolvimento](../compose.dev.yml). Garantir que o executor tenha `tsx`, o script, acesso ao banco e à rede privada `ner`; conferir a imagem final em vez de presumir que inclui dependências de desenvolvimento. Nenhuma porta publicada ou socket Docker no app. Manter CPU e memória limitadas. Isolar o serviço por perfil de execução se necessário.
- [ ] Agendar após o backup, com fuso declarado, sem conflitar com a janela de manutenção. Um único executor por banco, trava liberada em queda. Antes de subir o NER, `plan` diferencia nenhuma alteração, só revogações/revisões ou texto a inferir. Não pular retirada por não haver texto novo.
- [ ] Com texto: subir `soap-ehr-ner`, aguardar saúde e versão dos modelos com tempo máximo; rodar `run` e `verify`, encerrar com código de saída significativo. Em sucesso, erro ou interrupção, parar apenas a instância iniciada pelo job e de uso exclusivo dele. Se existir consumidor diurno, não desligar seu serviço. Tratar reinício inesperado e execução abandonada. Sem reprocessamento infinito.
- [ ] Registrar duração fria/quente, p50/p95/p99, pico de RAM, lote, filas, reaproveitamentos, contagens de revogação/falha e última publicação válida. Alerta por falha ou perda de uma janela, sem texto nem identificadores. Proposta conservadora: sinalizar atraso ao perder a janela prevista e suspender consumo ao completar duas janelas sem fotografia válida; testar relógio/fuso e pactuar antes da ativação.
- [ ] Medir em máquina local com amostras sintéticas curtas, longas e muitas frases. Na VPS só com autorização. Não confundir tempo de carga dos modelos, tempo até serviço saudável, latência por nota e duração total do lote. Não duplicar os agendamentos Hermes de pesquisa.

**Aceite 5:** dois disparos simultâneos geram uma execução; lote sem alteração não carrega pesos; lote apenas de exclusão remove dados; falha de saúde, interrupção e erro de verificação deixam a política segura e o serviço no estado devido. Desabilitar o agendamento não altera nenhuma nota. Documentar execução manual, recuperação da trava e reprocessamento por versão.

### Registro da etapa 5

**Base:** `92a8ddd` na branch `feat/v0.4-ner-service`. Execução de 21/12/2026, só em ambiente descartável (projeto Compose `etltest`, rede e porta próprias, PostgreSQL 17 e NER reais, dados inventados). Nenhuma VPS, nenhum dado real, nenhum agendamento ativado.

**Entregue:**

- **`scripts/omop-nightly.sh`** (`run` e `check`), no host, sem socket Docker no app. `run`: trava do host, recuperação de NER órfão, `plan`, **NER só se `notesToProtect > 0`**, espera de saúde com limite, `run`, `verify`, parada do NER **somente se foi o job que o subiu**, confirmada por `ps`. Códigos de saída distintos (10 a 15, 20, 30). `run` nunca é pulado por falta de texto novo, para que retiradas e mudanças de política sejam aplicadas.
- **Estágio `etl` no `Dockerfile`** e serviço `soap-ehr-etl` (perfil `etl`): a imagem de produção do app não tem `tsx` nem `app/`, e o ETL precisa dos dois. O estágio `runner` ficou intacto (0 linhas removidas do `Dockerfile`).
- **`soap-ehr-ner` com perfil `ner` e `restart: "no"`:** `docker compose up -d` agora sobe só o banco e o app. O NER deixou de ser residente.
- **Observabilidade sem texto:** `log.jsonl` com durações (plano, prontidão do NER, execução, verificação), memória de pico quando há amostra (senão `unknown`), e os relatórios de contagem do próprio ETL. `check` devolve ok, atraso (26 h) ou vencido (50 h).

**Evidência:**

| Prova | Resultado |
| --- | --- |
| `omop-nightly.test.ts` (16 testes, `docker` falso, uma falha injetada por ramo) | passam |
| Mutantes do script | 19 aplicados um a um; 5 sobreviveram na primeira rodada (4 lacunas de teste e 1 mutante meu sem efeito), foram cobertos e a rodada final terminou com **0 sobreviventes** |
| Docker real, sem alteração | NER não sobe (`ner: not_needed`), 2 s no total |
| Docker real, 1 nota nova | NER sobe, fica saudável em 6 s, nota protegida, NER removido; 8 a 9 s no total; pico do NER 308 a 401 MiB |
| Docker real, mesmo texto de novo | reaproveitado, NER não sobe |
| Docker real, só uma retirada (paciente inativado) | NER não sobe; `note`, `person` e `visit` foram a 0 na carga seguinte |
| Docker real, dois disparos simultâneos | saídas `0` e `20`; **uma** linha nova em `etl_run` |
| Docker real, SIGTERM com o NER subindo | exit 30; NER removido, trava liberada, nenhum contêiner do job |
| Docker real, NER sem ficar saudável (limite de 1 s) | exit 11; NER removido; noite seguinte normal |
| Varredura de privacidade (log, status, relatórios, 23 KB de tabelas e saídas) | nenhum nome, telefone, CPF, data real nem título; só o marcador `[CONTATO]` |
| `pnpm run test`, `typecheck`, `build` | 464 testes, 0 falhas, 32 ignorados (opt-in); typecheck e build passam |

**Defeito achado só no Docker real:** `docker compose rm` não aceita `-t` e o erro era engolido, o que deixava o NER ligado com o status dizendo "parado". Agora a parada é verificada e uma falha vira o evento `ner_stop_failed` e o código 15, com retentativa na noite seguinte.

**Restrições e o que falta:**

- **Agendar** o job na VPS, no fuso do consultório, depois do backup e fora da janela de manutenção: **não feito**, exige autorização e a confirmação dos horários.
- **Medição na CPU de destino** (duração a frio e a quente, p50/p95/p99 por nota, p95 abaixo de 500 ms): **não feita**. Os números locais acima são só do Mac com dados mínimos. O pico de memória do contêiner do job não foi amostrado, porque a execução durou cerca de 1 s, e o limite de 1 GiB dele não foi dimensionado por medição.
- **Alerta:** `check` só informa. Ligar o código de saída a um aviso, e fazer a leitura recusar uma fotografia vencida, ficam para a implantação e para a etapa 6.
- **Versão dos modelos:** é validada pelo próprio cliente na primeira chamada (versão fora da lista autorizada bloqueia o lote, como `privacy_incomplete`); não há checagem de versão separada antes da execução.
- **Trava do host:** a tomada de uma trava velha por dois processos no mesmo instante exótico não é atômica; o que garante uma única publicação é a trava do banco, que já existia.

**Próximo passo:** a etapa 6 precisa do papel de leitura e das visões restritas (etapa 4, parte restante). A etapa 7 (contrato de revisão) é independente e pode seguir em paralelo.

## Etapa 6

### MCP lê visões, não o prontuário identificado

**Hoje:** [servidor](../app/lib/mcp/server.ts) registra `localizar_paciente`, `listar_agenda` e `listar_registros`. O [repositório](../app/lib/mcp/records.server.ts) usa Prisma no canônico. [Contrato 0.3](mcp.md) usa IDs reais, menções `@P<id>`, iniciais, datas e cursor codificado. É uma mudança incompatível, não uma troca invisível de conexão.

- [ ] Criar visões PostgreSQL comuns, não materializadas, com lista explícita de colunas: notas e seções protegidas, perfil mínimo se necessário, depois medidas. Uma view comum não mantém outra cópia física.[10] Separar proprietário sem login com privilégios mínimos e papel de leitura sem herança indevida. Revogar acesso via `PUBLIC`, grants herdados, funções auxiliares, tabelas base e escrita. Restringir `search_path`; qualificar relações. Testar em conexão real como leitor, não como proprietário.
- [ ] Injetar no repositório de leitura um pool `pg` exclusivo, sem fallback para a conexão Prisma do app. Autenticação e auditoria continuam no servidor, fora da consulta de conteúdo. Restringir ferramentas por escopo e paciente autorizado; uma referência não concede acesso. A conexão clínica do monólito continua sensível: comprovar por testes de dependências que não há caminho alternativo por ferramenta.
- [ ] Aplicativo assistencial autorizado resolve nome e agenda **fora do modelo**, fornece referência opaca limitada ao contexto. No contrato estrito, remover `localizar_paciente` por nome e `listar_agenda` identificada da lista de ferramentas. Não implementar atalhos de resolução via prompt, reidratação ou FHIR. Migrar consumidores e a entrega `report` separadamente; não aceitar novos identificadores como se fossem os numéricos antigos. Sem integração pronta, manter o cliente afetado desligado na virada.
- [ ] `listar_registros`: preservar seleção S/O/A/P e ordem das narrativas, sem título livre original. Retornar datas relativas entre eventos ou granularidade aprovada; não calcular `dias_atras` contra hoje usando data deslocada. Novo cursor opaco vinculado à geração, paciente e filtros; não codificar a data original em base64. Ordenar por data protegida e chave estável. Na troca de geração, invalidar cursor e pedir reinício, sem misturar páginas.
- [ ] Envelope contém atualização da base, cobertura completa/parcial/indisponível e avisos. Não devolver texto sem proteção, nem dizer “sem registros” quando faltou cobertura. Tratar texto livre como dado não confiável. Preservar limite de página e auditoria mínima; erro ao cliente e ao log sem payload. Revisar [escopos](../app/lib/auth-scope.ts), `handler.server.ts`, `shared.ts`, testes HTTP, integração e documentação da mudança.
- [ ] Levantar chamadores de `scrubClinicalText`, incluindo plugins e exportação. Nota em edição não está na fotografia: uma saída nova exige proteção completa própria ou bloqueio recuperável. Não alegar que o job protege esses caminhos, nem atrasar a construção da réplica para ligá-los. Antes de expor um caminho, provar sua proteção ou mantê-lo desabilitado. A UI continua salvando o rascunho.

**Aceite 6:** token `agent` não acessa FHIR, reidratação, revisão, cadastro ou agenda; leitor não consulta `public`, mapas, chaves de datas nem tabelas base; escopos não autorizados não entram em `/mcp`. Testar acesso cruzado, página inválida, sinalização de atraso, título livre, seções com linhas vazias, Unicode e ausência de NER por requisição. Com NER parado e fotografia segura, histórico funciona. Com fotografia insegura, falha fechada. Reversão desativa o contrato novo sem voltar ao leitor identificado.

## Etapa 7

### Revisão no momento de uso, não uma caixa de entrada obrigatória

**7.1 · Modelo mínimo proposto.** A observação tem ID lógico estável atribuído pelo prontuário; não é o índice do array nem o código do tipo. A [estrutura Prisma](../prisma/schema.prisma) já versiona composições. Definir primeiro o contrato de leitura de uma observação e testar com composição sintética. Aplicar migration aditiva e ativar escritas apenas com a etapa 8, quando existir referência válida. Não criar tabela temporária de fatos.

- [ ] Tabela proposta `ExtractionReview`, no prontuário protegido, somente eventos de decisão: ID, versão da composição de enriquecimento, ID da observação nessa versão, revisão sequencial, decisão, ator autorizado, instante do servidor, chave de idempotência e motivo codificado se necessário. FK para `CompositionVersion` e ator, validação do item dentro do JSON pelo servidor. Unicidade por alvo/revisão e por requisição no escopo correto. Sem trecho, valor, unidade, cópia de `content`, EHR paralelo ou chave de retorno do ETL.
- [ ] **Uma autoridade para o estado:** para extração vigente, nenhuma decisão = `unverified`; última decisão válida = `verified` ou `rejected`. A origem e o vínculo são imutáveis no conteúdo openEHR. Montar o estado corrente na leitura com a trilha; não gravar outro estado mutável no JSON. Se serializar o conjunto para intercâmbio, derivá-lo da mesma leitura. A fila é uma consulta opcional, não uma linha para cada obrigação.
- [ ] Resolver em lote decisões das observações visíveis, sem uma consulta por ponto. Contrato interno para todos os leitores: ID lógico, revisão, vigência, tipo/componentes, valor/unidade, instante e fundamento temporal, origem, estado, e ponteiro privado só na UI autorizada. ORM e JSON não atravessam diretamente a fronteira de saída.

**7.2 · Escrita clínica interna.**

- [ ] Propor ação autenticada da aplicação, não ferramenta MCP nem escrita FHIR. Entrada mínima: alvo, versão esperada, decisão, chave de repetição. Derivar ator, paciente efetivo e horário no servidor. Exigir sessão clínica, permissão de revisão e acesso ao prontuário; não restringir ao autor da nota nem conceder a qualquer leitor. Conferir proteção de origem da requisição. Proibir alteração do valor pelo botão Verificar.
- [ ] Transação: reler alvo vigente e versão da fonte, validar paciente, seção, faixa e evidência, serializar a decisão concorrente, acrescentar evento + auditoria + invalidações. Repetir o mesmo pedido devolve o resultado original; decisão concorrente desatualizada devolve conflito, atualiza o ponto e não sobrescreve o colega. Em falha, manter estado visual anterior e rascunho.
- [ ] Permitir verificar ou rejeitar um item. Uma PA tem uma decisão para o par, não uma por componente. Uma rejeição exige confirmação deliberada. Retificação posterior é novo evento auditado, sem apagar o anterior, e só sobre a mesma evidência vigente. Se a fonte estava errada, usar correção versionada do registro; não editar silenciosamente o texto ou o número pelo gráfico.
- [ ] Verificar altera estado e versão da projeção, não cria outra observação ou consulta. Rejeitar elimina de séries, últimas medidas, resumos, busca ativa e cálculos, com revogação imediata nas visões. Reprocessamento não apaga decisões, nem ressuscita rejeições pela mera troca da versão do extrator.

**Aceite 7:** ausência de revisão por tempo indefinido continua visível. Abrir, fechar e navegar não gravam. Duas sessões com decisões incompatíveis têm um vencedor e um conflito. Não há revisão entre pacientes, sem privilégio, com evidência divergente ou após substituição. Queda entre evento e auditoria reverte ambos. O médico autorizado que não escreveu a nota pode conferir.

### Registro da etapa 7

**Base:** `cb5c9fa` na branch `feat/v0.4-ner-service`. Execução de 21/12/2026, só em PostgreSQL 17 descartável local; a migration não foi aplicada em nenhum outro banco.

**Entregue (7.1 e o serviço do 7.2):**

- **Tabela `ExtractionReview`** (migration aditiva `20261221000000_extraction_review`): só eventos de decisão (versão da composição, ID lógico da observação, revisão sequencial, decisão, revisor, chave de repetição, instante do servidor). Sem valor, trecho, evidência nem cópia do conteúdo. Unicidade por alvo e revisão e por revisor e chave. CHECK em `decision` e `revision`, e um gatilho que **recusa UPDATE e DELETE**: a trilha é só de acréscimo também no banco. Reversão documentada na própria migration.
- **Identidade da observação:** o `uid.value` do `OBSERVATION` dentro da composição, atribuído pelo prontuário. Nunca índice, título nem código do arquétipo.
- **Estado único** (`app/lib/enrichment/review.ts`): sem evento = `unverified`; senão, o último evento (`verified` ou `rejected`). O estado não é gravado no conteúdo. `resolveReviewStates` lê o estado de muitos pontos em **uma consulta**, só leitura.
- **Decisão** (`app/lib/enrichment/review.server.ts`), numa transação com a auditoria:
  - atores: só sessão `full` de profissional ativo (tokens `reminders`, `report` e `agent` são recusados); o ator, o paciente efetivo e o horário vêm do servidor;
  - paciente: versão de outro paciente = `not_found` (não revela existência); paciente fundido e destino são o mesmo;
  - versão substituída = `superseded`; observação inexistente = `observation_not_found`;
  - concorrência: trava consultiva por alvo; `expectedRevision` defasada = `conflict` com o estado atual (a interface recarrega só aquele ponto); repetir a decisão corrente = `unchanged`;
  - repetição: a mesma chave devolve o resultado original, sem novo evento nem nova auditoria; a chave reutilizada para outro pedido = `idempotency_conflict`;
  - retificação (verificar depois de rejeitar e o inverso) é um novo evento; nenhum é apagado;
  - qualquer revisor autorizado pode conferir, não só o autor da nota.

**Evidência (21/12/2026):**

| Prova | Resultado |
| --- | --- |
| Testes puros (estado, identidade, validação do pedido) | 11 passam |
| Integração contra PostgreSQL 17 real (15 testes: verificar, repetir, corrida com sobreposição forçada, conflito, retificação, outro paciente, paciente fundido, versão substituída, escopo e ativo, auditoria atômica, trilha imutável por SQL, leitura em lote sem escrita) | passam |
| Migration | aplicada **do zero e como atualização** de um banco na versão anterior; sem divergência com o `schema.prisma` |
| Mutantes | 23 aplicados um a um; 3 sobreviveram na primeira rodada (corrida sem sobreposição real, repetição com outra revisão esperada, auditoria fora da transação), foram cobertos e a rodada final terminou com **0 sobreviventes** |
| `pnpm run test` | padrão: 490 testes, 443 passam, 47 ignorados (opt-in), 0 falham. Com o banco descartável: 470 passam, 20 ignorados, 0 falham. `typecheck` e `build` passam |

**Fora desta fatia, de propósito:**

- **Rota e botões** (Verificar e Rejeitar): o plano manda ligar a escrita só com a etapa 8 e a interface na 10. O serviço já recebe `ReviewRequest` validado; a rota precisa de sessão (`requireUserSession`), checagem de origem e o mapeamento dos códigos para HTTP (`conflict` e `unchanged` e `idempotency_conflict` = 409, `not_found` = 404, `forbidden` = 403, `invalid` = 400, `superseded` = 409).
- **Leitor do valor e da proveniência**, template de enriquecimento e extensão do RM (`DV_QUANTITY`, `uid` no schema Zod): etapa 8. A 7 só fixou a convenção do `uid`.
- **Vigência da fonte:** o serviço recusa uma versão substituída, mas **não relê a nota de origem**. Se a nota for retificada, a composição de enriquecimento só fica substituída quando o processamento da 8 rodar; a 8 deve fechar essa janela revalidando a versão de origem e o `contentHash` na transação de decisão.
- **Revogação nas visões do OMOP** e a invalidação do IMC dependente: a decisão já vale na leitura imediatamente (o estado vem da trilha), mas a revogação física depende do controle de vigência da etapa 4 (parte pendente) e do cálculo da 8 e da 9.
- **Código de motivo da rejeição:** não incluído (o plano diz "se necessário"); a coluna entra depois por migration aditiva, se a clínica quiser.

**Decisão pendente com você:** quem pode revisar. Implementei o padrão conservador: qualquer profissional ativo com sessão completa, inclusive quem não escreveu a nota, e nunca `agent`, `report` ou `reminders`. Se existir um papel mais restrito (por exemplo só o autor ou certas especialidades), é uma mudança pequena em `recordExtractionReview`.

## Etapa 8

### Ampliar o subconjunto openEHR e o extrator determinístico

**8.1 · Modelo e persistência.** O [RM local](../app/lib/ehr/rm.ts) só admite `DV_TEXT` no `ELEMENT` e seu leitor narrativo toma o primeiro evento/item. [Composições](../app/lib/ehr/compositions.server.ts) hoje classificam todo template não SOAP como narrativa e podem concluir um agendamento ao escrever. Não reutilizar esse caminho às cegas.

- [ ] Adicionar template de enriquecimento explícito, registrado em [knowledge.server.ts](../app/lib/ehr/knowledge.server.ts) e `app/lib/ehr/templates/`. Manter SOAP e narrativa antigos compatíveis, inclusive vazios. Separar leitores por template, não por “não SOAP”. Garantir que enriquecimento não vira consulta, `NOTE`, narrativa vazia, entrada de resumo textual, novo encontro, evento de agenda ou entrada do próprio extrator. Testar listagem, leitura por ID, contagens, anexos e importações existentes.
- [ ] Estender Zod com união discriminada para `DV_QUANTITY`, `DV_PROPORTION` percentual, `CLUSTER`, elementos de protocolo e vínculos necessários; validar tipo, unidade, nó, cardinalidade e evento conforme template. Preservar `DV_TEXT`. Não alegar implementação integral do RM/ADL. Validar nós e restrições contra as revisões ADL fixadas na entrega.[8][9][23]
- [ ] Para cada fonte versionada com resultados, produzir composição de enriquecimento vinculada, com uma `OBSERVATION` identificável por ocorrência, não uma composição por sinal. Manter evento original e versão da fonte. Atributos imutáveis em `protocol` → extensão `CLUSTER.extraction_provenance.v1` **local**, com `LINK` à fonte versionada, seção/nó, ocorrência, intervalo UTF-16 `[início,fim)`, extrator/versão, data de extração e fundamento da data clínica. Usar referências aos insumos e versão da fórmula para cálculos. Não usar `FEEDER_AUDIT` como indicador genérico de extração interna. Não gravar um segundo trecho.[8][9]
- [ ] `composerUserId` é obrigatório hoje. Projetar autoria técnica explícita sem login interativo nem token, `Contribution` e auditoria próprias; o autor da nota não é o extrator e o revisor não é o aferidor presumido. Garantir que não surja um profissional fictício na agenda ou em `PROVIDER`. Preservar integridade de links nas fusões de paciente.
- [ ] Compor a partir do texto da seção que efetivamente aparece no histórico, antes de normalização ou mascaramento. O `text` retornado por `extractVitals` é efêmero; não persistir nem registrar. Verificar integridade com a versão e `contentHash` protegidos. Não reutilizar posições de texto mascarado para destacar o original.

**8.2 · Catálogo comum.** No código da base, `VitalFact` só cobre PA e peso. O roadmap já mencionava altura, IMC, FC, SpO₂, temperatura e glicemia capilar. Frequência respiratória e as duas circunferências entram explicitamente agora. Começar pelo Objetivo SOAP (`SOAP_NODE_IDS.objective`, `at0002`). Narrativas e outras seções exigem regras de contexto validadas antes de ampliar. Não se consultou a frequência desses sinais em prontuários reais.

A tabela orienta o catálogo versionado de regras e mapeamentos; não copiar regex entre renderizador, FHIR e ETL. Arquétipos abreviados após `openEHR-EHR-OBSERVATION.`. Números `at…` são nós locais de cada arquétipo, **não** códigos universais. A coluna Ext. indica o slot `CLUSTER` de protocolo no ADL consultado. LOINC e unidades para sinais vitais seguem a referência R4; confirmar código, método, domínio e vigência no vocabulário de destino antes de liberar.[5]

| Onda / medida | Arquétipo · dado · Ext. | Unidade / LOINC para FHIR | Regras e contraexemplos obrigatórios |
| --- | --- | --- | --- |
| A · Pressão arterial | `blood_pressure.v2` · `at0004` e `at0005` · `at1058` [11] | `mm[Hg]` · painel `85354-9`, PAS `8480-6`, PAD `8462-4` | Preservar formatos e conversões já testados, distinguir PAM; par íntegro, não juntar componentes de momentos diferentes. |
| A · Peso | `body_weight.v2` · `at0004` · `at0027` [12] | `kg` · `29463-7` | Gramas, quilos, decimal, peso atual; não variação, meta, dose, peso de outra pessoa ou peso histórico sem data. |
| B · Altura / estatura | `height.v2` · `at0004` · `at0022` [20] | `cm` · `8302-2` | Metros e centímetros, vírgula ou ponto. Testar abreviações locais, comprimento de lesão, altura uterina e unidade ambígua. |
| B · IMC | `body_mass_index.v2` · `at0004` · `at0015` [13] | `kg/m2` · `39156-5` | Calculado, não nova leitura de texto. Não duplicar um IMC já estruturado do mesmo evento. |
| C · Frequência cardíaca | `pulse.v2` · taxa `at0004` · `at1056` [14] | `/min` · `8867-4` | FC e bpm no contexto correto. Não assumir que pulso periférico é sempre FC; distinguir frequência fetal, respiratória, meta e ritmo. |
| C · Frequência respiratória | `respiration.v2` · taxa `at0004` · `at0058` [15] | `/min` · `9279-1` | FR, incursões respiratórias, irpm; não fator reumatoide, sigla solta ou frequência programada do ventilador. |
| C · Saturação periférica | `pulse_oximetry.v1` · `at0006` · `at0059` [16] | `%` · `2708-6`; `59408-5` adicional se método compatível | SpO₂/SpO2, oximetria explícita. Não FiO₂, fluxo de O₂, gasometria ou alvo. Não inferir método de uma sigla ambígua. |
| D · Circunferência da cintura | `waist_circumference.v1` · `at0004` · `at0012` [17] | `cm` · validar código por sítio | Preservar ponto anatômico e método se declarados. “CC” sem contexto não basta. Não misturar quadril ou perímetro cefálico. |
| D · Circunferência abdominal | Candidato `body_segment_circumference.v1` · segmento `at0004`, valor `at0008` · `at0016` [18] | `cm` · validar conceito específico | Só para medida abdominal distinta de cintura e de órgão/feto. Manter série própria quando sítio não equivale a cintura. Não converter “CA” isolado nem inventar nível umbilical. |
| E · Temperatura corporal | `body_temperature.v2` · `at0004` · `at0062` [21] | `Cel` · `8310-5` | Distinguir temperatura corporal de ambiente, preferência de sítio se informado; unidade explícita ou convenção validada. |
| E · Glicemia capilar / HGT | `laboratory_test_result.v1` · `at0097` + `CLUSTER.laboratory_test_analyte.v1` · `at0117` [19][22] | `mg/dL` se aplicável · confirmar método e código | Exigir contexto capilar; não HbA1c, resultado venoso, meta ou pedido. Não inferir jejum. Não classificar como sinal vital FHIR por conveniência. |

- [ ] **Particularidade da SpO₂:** o nó do arquétipo é `DV_PROPORTION`, tipo percentual `2`, denominador `100`. Em teste sintético, 97% tem numerador 97, volta como 97 `%` em FHIR/OMOP e não como 0,97 nem 9.700. Não tratar todos os elementos numéricos como `DV_QUANTITY`.[16][23]
- [ ] **Circunferências:** revisar convenções clínicas locais antes de equiparar abreviações. Cintura identificada usa o arquétipo específico; o genérico só vale para segmento distinto e adequadamente identificado. Quando duas expressões são sinônimas na mesma evidência, manter um evento. Sem equivalência demonstrada, não fundir tendências ou forçar código mais específico.[17][18]
- [ ] **IMC:** primeira política proposta: peso em kg dividido pela altura em metros ao quadrado, com par inequívoco do mesmo atendimento e contexto, sem buscar automaticamente altura de outra consulta. Preservar precisão interna; arredondar só na apresentação. Guardar IDs e versões das entradas e regra. Sem par válido, não calcular. Se qualquer insumo estiver pendente, indicar “calculado com dado não verificado”; se ambos conferidos, “calculado com dados verificados”, não “IMC conferido pelo médico”. Rejeição ou substituição invalida o IMC antes do recálculo. A ação de revisão abre os insumos.
- [ ] **Tempo e contexto:** preferir instante explicitamente ligado à medida. Para medida atual sem hora no Objetivo, usar referência do atendimento com etiqueta de inferência e precisão conhecida, não fabricar hora de coleta. Não converter uma menção retrospectiva sem data segura em medida atual. Distinguir evento, registro, extração e revisão nos testes com fusos e histórico. Valores de referência, negações, hipóteses, instruções, medidas familiares e metas não geram pontos.
- [ ] **Qualidade:** cada regra nova traz formatos positivos, ambíguos e negativos, unidades, limites técnicos justificados com o responsável clínico, exemplos sintéticos de grafias vizinhas e comentários sobre risco/contraexemplo. Faixa de referência clínica não é filtro de normalidade: extremo verdadeiro não desaparece por ser anormal. Medir precisão, recall, erros de valor, unidade, contexto, tempo e localização por tipo em amostra anotada independente. Não aplicar o limiar do NER de pessoas como se medisse a qualidade da extração clínica.

**8.3 · Operação normal e retroativa.**

- [ ] Depois do commit da nota, executar fora da transação de salvamento. Descobrir versões pendentes por varredura paginada e marca técnica de processamento durável, inclusive “sem resultado”, com recuperação após reinício. Nenhuma dependência de NER, Qwen ou OMOP. Cobrir vias de criação, importação, retificação e histórico; nunca observar rascunho nem o próprio enriquecimento.
- [ ] Propor `pnpm enrich:backfill --dry-run` como padrão seguro, execução explícita com `--apply`, lotes com retomada e conciliação. Relatório agregado por tipo, nova/inalterada/substituída/ambígua/rejeitada, duplicações evitadas e falhas. Não inferir que já existe comando em `package.json`. Sem texto em stdout, arquivos de erro ou telemetria.
- [ ] Identidade da ocorrência: versão de origem, caminho da seção com ocorrência, intervalo, tipo e grupo de componentes. Separar chave de idempotência do processamento (inclui versão da regra) da identidade clínica. Reprocessar evidência e interpretação idênticas conserva ID e decisão. Correção do valor, unidade, data ou trecho não herda confirmação; reconciliar correspondências com o evento anterior e não promover de novo um rejeitado equivalente por deslocamento de borda. Conflito não resolvido fica fora da série e é contado, nunca escolhido por semelhança numérica.
- [ ] Preferir medida nativa quando houver vínculo inequívoco ao mesmo evento. Duas aferições iguais e independentes continuam duas. Serializar concorrência por versão; registrar `precedingVersionId`, `versionNumber` e trilha quando houver nova composição de enriquecimento. Carregar decisões preservadas pela referência imutável à mesma evidência, sem copiar eventos nem atribuir revisão à nova interpretação.

**Aceite 8:** validar ida e volta de dados e procedência dos tipos da tabela, testes legados intactos, zero alteração da nota original e da agenda, nenhum enriquecimento recursivo. Duas execuções e uma retomada após interrupção dão os mesmos fatos e decisões. Erro de extração nunca perde texto. Relatar por tipo o que está mapeado, o que foi medido e o que ainda impede a liberação.

## Etapa 9

### Projetar a medida sem esconder a revisão

**9.1 · FHIR R4 (4.0.1), canal clínico autorizado.** Hoje a [Observation do SOAP](../app/lib/fhir/soap.ts) é o Objetivo inteiro em `valueString`, com `status=final`. Manter esse contrato e seus IDs. Ele não torna final uma medida extraída. O [CapabilityStatement](../app/lib/fhir/capability.ts) anuncia apenas `read` de Observation. A proposta é estender a API, não subir servidor nem persistir cópias FHIR.

| Pergunta do consumidor | Contrato proposto para a nova `Observation` quantitativa |
| --- | --- |
| Já foi conferida? | `Observation.status = preliminary` enquanto a transcrição não for conferida; `final` quando a conferência concluir a observação derivada. É o mapeamento do projeto para o ciclo de vida, não um código universal de revisão. `final` sozinho não prova a conferência nem uma nova aferição.[1] |
| É extração, cálculo ou captura direta? | Extensão local `capture-origin` em `Observation.extension`, `valueCode`. Preservar `text-extraction` depois da verificação. Não usar `method`, `interpretation`, `performer` ou cor para representar essa origem. |
| Qual é o estado exato no soap-ehr? | Extensão local `extraction-review` com `unverified` ou `verified` nas extrações ativas. IMC informa em extensão própria `input-review` se há entrada pendente. Expor aviso legível, sem evidência textual, em `note` e na apresentação. |
| Quem fez o quê e quando? | Um `Provenance` da extração, outro para cada decisão humana. `target` aponta à versão do resultado, `recorded` registra a operação, `activity` distingue o ato, `agent.who` identifica software ou profissional autorizado. Não inventar links para recursos inexistentes; usar referência lógica tipada por identificador quando apropriado.[3] |
| Qual documento originou o número? | `Provenance.entity.role = source` e `entity.what` → `Composition` identificada pela versão já fornecida pela API da nota. No R4, `Composition` **não** é alvo de `Observation.derivedFrom`. Usar este último para ligar o IMC às `Observation` de peso e altura. Não criar `DocumentReference` fictício.[2][3] |

- [ ] Definir e versionar perfil local, `StructureDefinition` com URLs canônicas absolutas sob domínio controlado, `CodeSystem` e `ValueSet` documentados. Conferir extensões aplicáveis antes de criar locais. Validar que os campos adicionais apenas detalham o ciclo de vida, não invertem seu significado se ignorados. Não usar só `meta.tag`. Cliente sem suporte à extensão ainda vê `preliminary` e o aviso.[1][4]
- [ ] Uma PA = painel com dois `component`, sem `valueQuantity` no painel; as outras medidas usam `valueQuantity` com UCUM e LOINC compatíveis. `subject` obrigatório no perfil, `effective[x]` é o tempo clínico, `issued` é a disponibilização daquela versão. Incluir referência ao encontro real quando existir. Validar contra os perfis aplicáveis de sinais vitais, sem atribuir esse perfil automaticamente a HGT e circunferências.[5]
- [ ] Em [rotas](../app/routes.ts), [IDs](../app/lib/fhir/ids.ts), [store](../app/lib/fhir/store.server.ts), [leitura por ID](../app/routes/fhir.Observation.$id.ts) e [OpenAPI](../app/lib/openapi/spec.ts): namespace de IDs de medida distinto do SOAP; `GET /fhir/Observation/{id}`, `GET /fhir/Observation?patient={id}` com `category`, `code`, `date`, `status` e paginação. Sem `status` incluir ambos. Não misturar a Observation narrativa com um sinal vital. `Bundle` de busca com links estáveis. Adicionar `GET /fhir/Provenance?target=Observation/{id}` e leitura por ID. Documentar suporte real em `/fhir/metadata` e nos dois stores, Prisma e `API_DRY_RUN`.
- [ ] ID lógico estável, `meta.versionId` novo após decisão, leitura versionada `GET /fhir/Observation/{id}/_history/{vid}` para alvos históricos resolvíveis sob autorização. Gerar com eventos/versões protegidos; sem tabela de snapshots FHIR. O identificador FHIR da composição atual já identifica a versão de origem; não anexar `_history` inexistente à nota. Validar que as referências emitidas resolvem para o mesmo paciente.
- [ ] Rejeição antes de finalizar: retirar da busca corrente e tratar como recurso removido (leitura atual `410 Gone` quando há registro de remoção, sem valor ativo), mantendo histórico e proveniência da retirada. Não usar `cancelled` para simular uma aferição abortada. Se o registro já final foi publicado por engano e nunca deveria existir, devolver `entered-in-error` na leitura atual, sem valor utilizável. Substituição legítima não é erro: manter cadeia e sinal de substituição conforme a correção. Documentar como o cliente reconcilia retiradas e versões; nunca transformar rejeição em `final`.[1][24]
- [ ] Testes de contrato com exemplos sintéticos, incluindo transição de versão e rejeição. Rodar validador R4 local com perfis e dependências fixadas, sem subir dados a validadores remotos. Manter sessão/escopo clínico e checagem de paciente em leitura, versões e proveniência. Nenhum `PATCH` público de confirmação na 0.4.

**9.2 · OMOP CDM 5.4.2.** O CDM usa `measurement_type_concept_id` para procedência, não para decisão de revisão. Separa os componentes de PA em duas linhas. A tabela oficial não tem uma coluna de revisão de extração.[6]

- [ ] Projetar todas as medidas vigentes elegíveis, **inclusive as não verificadas**, do mesmo leitor canônico. Não reextrair `NOTE`. Resolver conceito padrão do domínio `Measurement`, unidade no domínio `Unit`, data protegida, pessoa, visita elegível e valor. LOINC textual não é `concept_id` OMOP. Validar tipo apropriado à origem no vocabulário instalado, inclusive eventual tipo NLP; não fixar código por suposição. `measurement_source_value` não guarda o trecho. `NOTE_NLP` não é necessário para revisão.
- [ ] O [vocabulário inicial](../omop/schema/bootstrap-vocabulary.sql) não cobre o catálogo. Preparar fixture de teste claramente isolada e validar o mapeamento contra versão licenciada antes de uso real. Registrar versão, código, domínio, situação e evidência por tipo. Se faltar mapeamento legítimo, reportar pendência técnica e não declarar esse tipo entregue no OMOP. Não trocar conceito para “verificado” nem esconder ausência de revisão como falha de vocabulário.
- [ ] Propor extensão **local**, sem alterar o DDL oficial: `omop.x_measurement_meta`, chave `measurement_id` (FK única), `origin`, `review_state`, `group_ref` opaca, componente, fundamento temporal e estado dos insumos se calculado. Sem valor clínico repetido, nota, evidência, revisor, data de revisão real ou ID do prontuário. Recriar da fonte em cada carga. `omop.v_measurement` une os campos permitidos e os metadados; bloquear publicação se faltar o par 1:1.
- [ ] Tornar essa visão o acesso padrão inclusive para pesquisa. Um consumidor do CDM puro não vê automaticamente a classificação local: não liberar exportação que perca essa distinção. Metadados locais e dicionário acompanham qualquer extração autorizada. Vincular medida à `NOTE` protegida por `measurement_event_id` e `meas_event_field_concept_id` somente com conceito de campo e semântica verificados. Índices do texto original nunca saem. PA mantém uma chave de grupo e uma decisão compartilhada para ambas as linhas.
- [ ] Incluir `MEASUREMENT` e auxiliares na substituição, invalidação, ordem das FKs, digests, contagens e verificação do ETL. O identificador do componente não muda com revisão. Nova decisão é delta de metadados, não novo evento nem nova inferência de texto. Rejeição revoga todos os componentes e dependências, sem apagar a anotação histórica original.

**9.3 · MCP.** Propor `listar_medidas(paciente_ref, tipo, periodo, revisao?, cursor?)` em `app/lib/mcp/tools/`. Ler somente a visão. `revisao` ausente inclui ambos. Entregar tipo, valor/componentes, unidade, tempo protegido, origem, revisão, aviso legível, atualização e referência opaca. PA volta agrupada antes de paginar. IMC explicita dependências pendentes. Nunca enviar destaque do texto original, autor/revisor ou link clínico. Resumos e últimas medidas preservam o aviso; sem ferramenta de escrita. Registrar ferramentas reais e atualizar contrato e testes.

**Aceite 9:** mesma medida tem mesma origem e estado em todos os leitores na mesma geração. `status=final` é filtro explícito; omitir filtro não perde pendentes. Cliente padrão vê o aviso mesmo sem conhecer as extensões. Testar FHIR legado, R4 válido, FKs, unidades, agrupamento, revogação, identidade de IDs e falha ao remover os metadados de uma medida. Não trocar o risco de falta de revisão por falsa certeza.

## Etapa 10

### Gráficos com conferência no histórico lateral

**Pontos reais de integração:** [rota SOAP](../app/routes/app.patients.$patientId.soap.tsx) carrega `previousNotes` e seleciona a aba de histórico. [ClinicalHistoryItem](../app/components/clinical-history.tsx) contém `id` da versão, `nodeId` e texto por seção. [HistoryPanel](../app/components/workspace/history-panel.tsx) já renderiza as seções e [filterHistory](../app/lib/history-filter.ts) usa S/O/A/P/+. Estender essa superfície, sem criar outro prontuário, página ou modal.

- [ ] **10.1 · Leitura e apresentação.** Reutilizar layout, tokens, temas e i18n. Seleção por série/unidade e intervalo; PA com PAS e PAD vinculadas; separar escalas de peso, altura e IMC, FC e FR, abdome e cintura. Ordenar pelo tempo clínico e chave estável; permitir escolher várias ocorrências no mesmo instante. Mostrar unidade, data e se foi inferida. Disponibilizar lista equivalente navegável por teclado e toque. Diferenciar “sem dados”, “processando”, “falha” e “nada neste filtro”.
- [ ] **10.2 · Sinalização.** Cor e preenchimento da série não mudam por revisão. Para pendente, anel fino vermelho apenas no contorno, com traço ou forma distinta, legenda “Extraído · não verificado”, texto acessível e foco visível. Não usar esse anel para indicar gravidade ou normalidade. Testar tema claro/escuro e sem cor. Verificado perde só o anel; o detalhe continua “Extraído do texto · verificado”. Filtro opcional “só verificados”, desligado por padrão.
- [ ] **10.3 · Seleção sem navegação.** Clique, toque, Enter ou Espaço abrem detalhe integrado: valor, unidade, tempo, origem e “Dado secundário extraído automaticamente do texto, sujeito a erros. Confira o trecho antes de usar.” Selecionar a aba do histórico, expandir a lateral se recolhida, revelar temporariamente apenas a seção oculta pelo filtro e rolar o painel, não o editor ou a página. Foco no destaque; respeitar redução de movimento. Fechar restaura filtros, posição e foco, sem envio automático nem perda do texto em edição.
- [ ] **10.4 · Ancoragem precisa.** Chave por paciente autorizado + versão + caminho/nó + ocorrência original, nunca índice da lista filtrada, título, data ou primeira correspondência textual. Se necessário carregar a versão exata sob autorização. Dividir a string original em antes, `<mark>` e depois com `slice`; sem HTML cru, normalização, `trim` ou substituição global. Conferir limites, versão e integridade antes de habilitar a ação. Para IMC exibir os dois valores e permitir ir a cada fonte. Não levar trecho a URL, analytics, armazenamento extra ou serviço externo.
- [ ] **10.5 · Decidir ou seguir.** Botões “Verificar extração” e “Rejeitar extração” junto ao destaque para profissional autorizado, sem obrigatoriedade. Mostrar que se confere a transcrição, não outra aferição. Fonte divergente, inacessível ou ausente: aviso local e verificação desabilitada; jamais adivinhar o trecho. Estado de envio por item. Somente após resposta do servidor remover o anel, atualizar o par de PA, o IMC e resumos. Em conflito, recarregar só a medida. Em erro, manter ponto, seleção e rascunho. Troca de paciente descarta seleção e respostas atrasadas.
- [ ] **10.6 · Proteções de uso.** Não exibir fila bloqueante, pendência obrigatória de fim de consulta nem revisão automática na leitura. Não permitir que uma falha do gráfico, da lateral ou do carregamento de medidas impeça a digitação ou o salvamento. Testar recuperação do rascunho criptografado, filtros desligados, duplicação textual, Unicode com emoji, CRLF, zoom, teclado e painel estreito.

**Aceite 10:** gravar uma consulta sintética sem verificar nada; abrir o histórico com todas as extrações válidas. Selecionar a segunda de duas ocorrências idênticas com O desativado. O destaque é o segundo trecho sem abrir modal. Fechar sem decisão não escreve. Conferir como outro médico autorizado remove apenas a borda do ponto certo e mantém sua origem após recarga. Rejeitar peso remove o IMC dependente, não a altura nem a nota. O rascunho iniciado antes do teste permanece idêntico.

## Verificação e liberação

### Cenário de referência entre as camadas

Criar dados exclusivamente sintéticos: um atendimento com uma PA completa, um peso e uma altura inequívocos. Todos os mapeamentos necessários estão disponíveis no banco de teste. Não há outra aferição. O IMC é calculado. A contagem abaixo exclui a Observation narrativa do SOAP. OMOP é contado por linhas ativas **após a carga** e MCP por eventos agrupados.

| Ação | Observações quantitativas ativas / FHIR | Linhas `MEASUREMENT` | Eventos MCP e gráfico | Evidência que precisa sobreviver |
| --- | --- | --- | --- | --- |
| Extrair sem revisão | 4 preliminares | 5 | 4 | PA tem dois componentes, não duas aferições; IMC indica insumos pendentes |
| Conferir a PA | 1 final, 3 preliminares | 5 | 4 | Mesma PA de origem textual, duas linhas com o mesmo estado, sem novo ponto |
| Rejeitar o peso | 1 final, 1 preliminar | 3 | 2 | PA e altura ativas; peso e IMC retirados, fonte e decisão preservadas |
| Repetir backfill e reconstruir OMOP | 1 final, 1 preliminar | 3 | 2 | Nenhuma rejeição ressuscita; nenhum texto duplicado ou original exposto |

Cenário complementar independente: verificar peso e altura sem rejeitá-los. O IMC passa a “calculado com dados verificados” e pode ser finalizado pelo cálculo concluído; o agente de cálculo não vira médico. Substituir depois a altura exige invalidar o IMC anterior. O filtro “só verificados” deve distinguir cálculo com insumos verificados de verificação direta.

### Provas antes de marcar cada etapa como feita

| Prova | Ambiente e falhas a induzir | Condição de passagem |
| --- | --- | --- |
| Privacidade · 4–6 | Massa sintética, transporte falso e imagem NER real isolada; modelo ausente, tempo esgotado, Unicode, erro de banco, falha no fim do lote | Sem texto bruto em saídas ou logs; revogação efetiva e isolamento SQL. Dados publicados podem continuar pseudonimizados; não prometer anonimato. |
| Qualidade do NER · 4–5 | Política congelada, corpus sintético e avaliação independente local autorizada | Recall pontual de PESSOA **> 90%** no sintético com pipeline completo; 98% é meta futura. Zero epônimos da suíte removidos e p95 abaixo de 500 ms por nota típica na VPS a medir com autorização. Reportar separadamente IC95, falsos positivos, custo por lote e RSS. Não transformar métrica populacional em bloqueio de requisição. |
| Enriquecimento · 7–8 | Testes puros e PostgreSQL descartável novo/atualizado, concorrência, reprocessamento e falha depois de salvar | Mesmo conjunto de eventos e decisões após repetição; nenhuma perda de rascunho ou troca de paciente. Relatório por tipo, com definição de erros antes de ajustar regras. |
| Interoperabilidade · 9 | FHIR R4, fixtures, validação local, banco com mapeamentos conferidos e ferramentas MCP HTTP | Paridade de estados, valores, unidades, vigência e cobertura por evento/componente; rejeição e substituição observáveis, sem exposição do mapa. |
| Fluxo clínico · 10 | Navegador no prontuário de desenvolvimento, sem dados reais; filtros, teclado, duas sessões, falha de rede e recarga | Destaque exato, confirmação opcional, estado persistido, recusa sem efeito colateral e mesma consulta recuperável. |

**Limite da evidência atual:** a dupla cobriu 74 de 77 nomes no gabarito v1 (96,1%; IC95 aproximadamente 89–99%). Não comprova limite inferior acima de 90%, nem valida as heurísticas escolhidas olhando esse gabarito. Preservar v1 e a reserva de um terço dos pacientes, não ler textos novos reservados no laboratório, revisar os cinco alarmes adicionais no ambiente privado e registrar o ensaio independente. O resultado real é reportado com intervalo, não um segundo corte automático. A meta pontual não elimina risco residual. Ver [experimentos](labs/ner-01-experimentos.md).

**Rotina de desenvolvimento:** teste que falha pelo comportamento esperado → implementação mínima → refatoração. Adicionar cada suíte nova à lista explícita de [package.json](../package.json). Executar os testes focados, `pnpm run test` com PostgreSQL de teste isolado, `pnpm run typecheck`, `pnpm run build`, validação sintética contra o NER, inspeção de permissões, validador FHIR local e roteiro de navegador aplicável. Registrar comandos, revisões, totais, testes não executados e motivos; não tratar o plano como evidência de aprovação.

**Ordem de ativação:** ensaio e reversão em ambiente descartável → autorização separada para infraestrutura e dados reais → bloquear leitura do legado → reconstruir, verificar e testar como leitor → habilitar MCP estrito após migrar seus clientes → ativar enriquecimento por tipo com leitura e revisão → backfill em lotes após ensaio e autorização. Suspender o consumidor afetado se houver dúvida de privacidade. Não desfazer decisões clínicas nem reabrir um leitor legado no rollback.

### Pendências que não reabrem a decisão de exibir as medidas

- Antes da etapa 5 em produção: confirmar a janela de execução, o limite operacional de atraso e a medição na CPU de destino. Nenhum outro serviço da VPS precisa ser redimensionado por este plano.
- Antes da virada do MCP: inventário de clientes de `@P<id>`, agenda e reidratação, política de datas e escopo do resolvedor fora do modelo. Provar o fluxo substituto e a autorização por paciente.
- Antes de liberar cada tipo: validar convenções locais, sítios de circunferência, unidade e amostra para HGT, limites técnicos e desempenho. Fixar revisão ADL e mapeamentos de vocabulário. Não inventar códigos ausentes; a conferência da terminologia é de desenvolvimento, não uma tarefa diária do médico.
- Antes de publicar o contrato FHIR: definir domínio canônico das extensões, política de versões e reconciliação de retiradas com os consumidores. Confirmar regras de autorização de revisão no app. Não assumir que `agent` ou `report` têm esse direito.
- Fora desta entrega: editar o texto original pelo gráfico, formulário nativo de medidas, LLM para inferir exames, servidor FHIR separado, segunda réplica, distribuição externa de dados, agenda no CDM e automação de condutas.

## Referências técnicas

Os números remetem às especificações e aos ADLs consultados. Nomes `x_`, extensões FHIR de revisão, decisões de interface e regras de liberação são propostas locais, não campos padronizados. Na implementação, fixar as revisões dos artefatos clínicos e revalidar os caminhos e as restrições.

## Sources

[1] https://hl7.org/fhir/R4/codesystem-observation-status.html — HL7 FHIR R4 — ObservationStatus

[2] https://hl7.org/fhir/R4/observation.html — HL7 FHIR R4 — Observation e derivedFrom

[3] https://hl7.org/fhir/R4/provenance.html — HL7 FHIR R4 — Provenance

[4] https://hl7.org/fhir/R4/extensibility.html — HL7 FHIR R4 — Extensibility

[5] https://hl7.org/fhir/R4/observation-vitalsigns.html — HL7 FHIR R4 — Vital Signs

[6] https://ohdsi.github.io/CommonDataModel/cdm54.html — OHDSI — CDM 5.4, MEASUREMENT

[7] https://ohdsi.github.io/CommonDataModel/cdmPrivacy.html — OHDSI — Preserving Privacy in an OMOP CDM Implementation

[8] https://specifications.openehr.org/releases/RM/latest/ehr.html — openEHR RM — EHR Information Model

[9] https://specifications.openehr.org/releases/RM/latest/common.html — openEHR RM — Common, LINK e FEEDER_AUDIT

[10] https://www.postgresql.org/docs/17/sql-createview.html — PostgreSQL 17 — CREATE VIEW

[11] https://ckm.openehr.org/ckm/rest/v1/archetypes/1013.1.3574/adl — openEHR CKM, ADL — OBSERVATION.blood_pressure.v2

[12] https://ckm.openehr.org/ckm/rest/v1/archetypes/1013.1.2960/adl — openEHR CKM, ADL — OBSERVATION.body_weight.v2

[13] https://ckm.openehr.org/ckm/rest/v1/archetypes/1013.1.2893/adl — openEHR CKM, ADL — OBSERVATION.body_mass_index.v2

[14] https://ckm.openehr.org/ckm/rest/v1/archetypes/1013.1.4295/adl — openEHR CKM, ADL — OBSERVATION.pulse.v2

[15] https://ckm.openehr.org/ckm/rest/v1/archetypes/1013.1.4218/adl — openEHR CKM, ADL — OBSERVATION.respiration.v2

[16] https://ckm.openehr.org/ckm/rest/v1/archetypes/1013.1.3084/adl — openEHR CKM, ADL — OBSERVATION.pulse_oximetry.v1

[17] https://ckm.openehr.org/ckm/rest/v1/archetypes/1013.1.2814/adl — openEHR CKM, ADL — OBSERVATION.waist_circumference.v1

[18] https://ckm.openehr.org/ckm/rest/v1/archetypes/1013.1.3790/adl — openEHR CKM, ADL — OBSERVATION.body_segment_circumference.v1

[19] https://ckm.openehr.org/ckm/rest/v1/archetypes/1013.1.2191/adl — openEHR CKM, ADL — OBSERVATION.laboratory_test_result.v1

[20] https://ckm.openehr.org/ckm/rest/v1/archetypes/1013.1.3210/adl — openEHR CKM, ADL — OBSERVATION.height.v2

[21] https://ckm.openehr.org/ckm/rest/v1/archetypes/1013.1.2796/adl — openEHR CKM, ADL — OBSERVATION.body_temperature.v2

[22] https://ckm.openehr.org/ckm/rest/v1/archetypes/1013.1.2881/adl — openEHR CKM, ADL — CLUSTER.laboratory_test_analyte.v1

[23] https://specifications.openehr.org/releases/RM/latest/data_types.html — openEHR RM — Data Types

[24] https://hl7.org/fhir/R4/http.html — HL7 FHIR R4 — HTTP, read e vread
