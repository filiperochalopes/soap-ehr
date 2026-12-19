# Handoff — soap-ehr v0.4.0 (do ponto zero)

Escrito em 10/12/2026. Leia com o `docs/roadmap.md` (seção v0.4) aberto. Idioma: pt-BR em tudo, commits em inglês (Conventional Commits; rodapé `Closes #N` quando o commit ou o PR atende o ticket inteiro, `Refs #N` quando falta algo), comentários de ticket em pt-BR.

**Para retomar o NER:** começar pelo [plano de experimentos, execução e melhoria semanal](labs/ner-00-plano.md). Ele atualiza a ordem e a proposta de empacotamento; as medições abaixo são históricas.

## Onde estamos

- **A 0.3 terminou e está em produção.** Tag `v0.3.0` = `69b9d71` = `origin/main` (merge por fast-forward). MCP somente leitura + layout de tela única. Não houve migration.
- **A 0.4 ainda não começou no código.** O que existe é só o **spike do NER** (fora do repositório) e a correção do roadmap (NER é da 0.4, não da 0.3).
- Ticket #2 (pai da 0.3): aberto até o usuário confirmar os testes manuais em produção; depois, fechar com comentário curto. Os #4 e #5 (NER) foram fechados como adiados para a 0.4.
- **Branch `feat/consultation-prep`** (a partir de `c6bd1ab`, **sem push, sem merge**), 4 commits convencionais: `refactor(ai)` parser compartilhado, `feat(plugins)` preparação da consulta (card, rota, i18n, teste de contrato), `test(e2e)` do cartão, `docs(roadmap)` (NER na 0.4, renumeração). Falta decidir o merge na `main` e o deploy (escritas de produção: pedir autorização).
- `scripts/zz-tmp-seed-layout.ts` é lixo local: apagar. Limpeza local do handoff da 0.3 (token de sessão `layout-session.json`, arquivos em `~/.hermes/profiles/coder/cache/scratch/`, servidor `:5199`, contêiner `soapehr-it-db`) ainda vale.
- **Adri (rotina das 18h):** assunto do usuário com a própria Adri; não faz parte deste handoff. Os tokens `agent` (id 6) e `report` (id 7) existem em produção e no Keychain (`soap-ehr-mcp-agent`, `soap-ehr-report`). `docs/handoff-adri-preparacao-consulta.md` ficou sem commit e é dispensável.

## O que é a 0.4 (resumo)

Dois eixos, um depende do outro:

1. **Anonimização rigorosa (NER de nomes).** Fecha o furo visto no MCP real: nome de acompanhante e de terceiros no texto livre passava.
2. **Enriquecimento de dados:** extrair sinais vitais (PA, peso, altura, FC, SpO₂, HGT) do Objetivo por **regras**, com proveniência (`CompositionVersion` + offsets + extrator/versão + estado `sugerido → confirmado | rejeitado`), painel de revisão, gráficos, `Observation` FHIR e `MEASUREMENT` OMOP. Exames por LLM só depois (D4.3).
3. **Réplica anonimizada `deid`** (o que o usuário chama de "duplicação de dados"): schema `deid` no mesmo PostgreSQL, reconstruível, falha fechada por linha, `pnpm deid:build --dry-run`, proveniência em `soap_ehr_etl`. Quando existir, o MCP lê dela (D4.6).

Critérios de pronto: roadmap, "Critérios de pronto da 0.4". O de NER é **recall de PESSOA ≥ 0,98 no pipeline completo**, zero epônimos da lista removidos, p95 < 500 ms por nota de ~4 mil caracteres **na VPS**, modelo na imagem Docker sem download em runtime.

## Spike do NER: resultado até agora

Tudo em `~/Desktop/Development/fhir-soap-record-local/ner-spike/` (fora do repo): `REPORT.md` (leia primeiro), `corpus.jsonl` (260 fragmentos sintéticos, 227 nomes, 70 sem nome), `gen_corpus.py`, `eval_ner.py` (ONNX genérico), `eval_noharm.py` (pacote NoHarm), `result_*.json`, `models/`, `noharm-pkg/`, `.venv`. Rodar Python com `env -u PYTHONPATH` e `./.venv/bin/python`.

| Pipeline / modelo | Recall estrito | Precisão | Sem-nome removido | p95 |
| --- | ---: | ---: | ---: | ---: |
| Regras + dicionário (hoje) | 17,6% | — | 0/70 | — |
| `rchuluc/bertimbau-large-ner-total-onnx` int8 (MIT) | 87,2% | 95,3% | 2/70 | 9,8 ms |
| `inples-tech/anonimato-ner-ptbr` (Apache-2.0) | 87,7% | 98,6% | 3/70 | 7,6 ms |
| NoHarm `o1.3` fp32 (MIT, pacote oficial, md5 conferido) | 68,3% | 89,2% | 14/70 | 3,8 ms |

- Os três falham nas mesmas classes: **palavra comum usada como nome** (Luz, Paz, Flor), **apelido/tratamento** ("seu Zé", "tia Dinha", "seu Anderson") e CAIXA ALTA isolada. Falsos positivos: epônimos (Epley, Framingham), marcas (Calzimag), instituições.
- **O NoHarm só foi medido em fragmentos curtos**, que é o modo em que o README dele admite perder recall (foi feito para documento inteiro). **Pendência nº 1:** gerar notas SOAP sintéticas longas (1–4 mil caracteres, vários nomes por nota) e reavaliar os três antes de escolher. Ele também traz blocklist própria e serviço FastAPI de referência (`github.com/noharm-ai/noharm-anony`, MIT; Dockerfile baixa `https://noharm.ai/anony/noharm-anony-onnx-o1.3.tar.gz`; o `o1.4` dá 404).
- Não testado: lista de exceções de epônimos/marcas, latência na VPS.
- Não entram sem licença declarada: `pucpr/*`, `pucpr-br/tempclin*`, Venturus AnonyMED-BR. O pacote ONNX do NoHarm tem licença MIT (confirmada pelo usuário e pelo repositório), então **não há bloqueio de licença** para ele.

## Plano da semana (proposto; o usuário quer fechar até a 0.5)

**0.4 (ordem):**
1. Reavaliar NER com notas longas; testar regras de tratamento + exceções + união. Escolher e **registrar a decisão num ticket** (modelo, licença, métricas, limites).
2. Camada NER no módulo de privacidade (`app/lib/privacy/`), **falha fechada**, modelo empacotado na imagem (sem download em runtime), `onnxruntime` em Node (`onnxruntime-node`) ou serviço local no compose: decidir olhando RSS e a imagem da VPS. Suíte de regressão de PII passa a cobrir o NER (RED→GREEN).
3. Extrator de sinais vitais por regras (PA e peso primeiro): vírgula decimal, "PA 13x8" em cmHg, valores implausíveis rejeitados, avaliação num conjunto anotado pequeno.
4. Tabela de fatos derivados (migração **aditiva**), job assíncrono fora da transação clínica, `pnpm enrich:backfill --dry-run`.
5. Painel de revisão, gráficos PA/peso, `Observation` FHIR, ETL OMOP `MEASUREMENT` (conferir type concept "NLP" 32858 no Athena e os LOINC/arquétipos antes de usar).
6. Schema `deid` + `pnpm deid:build`, MCP lendo de `deid` (D4.6).

**0.5** (plugins em repositórios próprios, ver roadmap): contrato `docs/plugins.md`, manifesto, registro/habilitação, extrair Calculadoras e depois MeuExame; o plugin "Preparação da consulta" e o chat interno entram como plugins. 0.6 = OAuth; 1.0 = estável.

## Decisões que o usuário ainda precisa tomar

- Modelo de NER final (após a reavaliação) e forma de empacotar (Node × serviço).
- Ordem exata dentro da 0.4 se quiser algo útil na próxima consulta: a recomendação é NER → sinais vitais → `deid`.
- D4.1–D4.8 do roadmap têm recomendações; confirmar antes de implementar cada uma.
- Ligar o cron da Adri só depois do ensaio e, idealmente, depois do NER (hoje o texto com nome de terceiros vai ao provedor do modelo e ao Telegram).

## Regras de trabalho (valem sempre)

- AGENTS.md: falha de plugin/NER/credencial vira aviso na tela, nunca a tela de erro; o rascunho clínico nunca se perde.
- **Produção: leitura até autorização expressa por escrita** (merge, deploy, token). Nada de `--remove-orphans`; PostgreSQL 17; `up -d --build --no-deps` só no serviço do app; tag de rollback da imagem antes do build. Nenhum dado real de paciente em corpus, log ou teste.
- Nunca imprimir segredos. KISS/YAGNI. `pnpm test` (com PostgreSQL real), `pnpm run typecheck`, `pnpm run build` e E2E antes de entregar; relatar o que não foi verificado.
- `package.json` `version` "2.0.0" não tem relação com a versão do app (`APP_VERSION`); não mexer.


## Atualização de 17/12/2026: NER em texto real, com revisão humana

Resultados, método, limites e pendências em [`docs/labs/ner-spike-nomes.md`](labs/ner-spike-nomes.md). Como tratar os dados de avaliação, o léxico de siglas e o protocolo de benchmark em [`docs/labs/avaliacao-ner-dados-e-benchmark.md`](labs/avaliacao-ner-dados-e-benchmark.md).

- O autor revisou 189 menções: **77 nomes confirmados** (gabarito humano v1). Precisão dos rótulos: 35B+9B concordando 96%; só 9B 5%; "adjudicado" pelo 35B (candidato recortado) 2%.
- BERTimbau-large: recall 85,7% (IC 76% a 92%); com filtro de siglas os falsos positivos caem de 177 para 26 e a precisão vai a 73%, sem perder recall. 3 modelos + filtro: 94,8% (IC 87% a 98%), precisão 29%. NoHarm e anonimato-ner: 75,3%. O LLM 35B lendo o texto inteiro: recall 94,8% (teto, viés a favor) e **precisão real de 89%**; as rejeições dele acertaram 80 de 80 na amostra revisada.
- **Nenhuma combinação de NER comprova 0,98.** Revisão: lista 1 e 2 inteiras; lista 3 com 20 de 90 revisados e 70 **declarados sem nome pelo autor, sem revisão individual**. O recall é um teto (até ~45 textos sem nome marcado poderiam ter nome, IC 95%).
- Nomes ficam no Subjetivo (52 de 61 textos). O dicionário do registro, que é o que a produção faz hoje, protege ~6% a 8%.
- Faltam: revisão individual das 70 da lista 3, um conjunto de teste separado (v2), regras de tratamento no texto real, latência na VPS e a decisão final registrada em ticket (sem conteúdo clínico).
- **Custo e sobreposição (17/12/2026):** cada modelo de NER usa ~350 a 410 MB de memória (pico do processo, ~50 MB de base) e 64 a 104 MB de disco; os 3 juntos ~735 MB. O NoHarm **não** é subconjunto dos outros: acerta 3 nomes que nenhum outro acerta. **BERT + NoHarm** (duas passagens) dá 93,5% de recall (94,8% com o dicionário do registro) com 96 falsos positivos; a terceira passagem (anonimato) acrescenta 1 nome por +89 falsos positivos. A VPS tem 12 vCPUs e ~10 GB livres: o Qwen 35B (~22 GB, só roda em Apple Silicon) **não serve ao caminho da requisição**; fica para a réplica `deid` e a rotulagem em lote, no Mac. A latência dos modelos de NER na VPS ainda não foi medida.
