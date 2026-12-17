# Handoff: reduzir os falsos positivos do NER de nomes (0.4)

Escrito em 17/12/2026 para quem continuar o spike de NER. Só métricas e categorias: nenhum texto de prontuário. Leia antes: [ner-spike-nomes.md](ner-spike-nomes.md) (resultados e método) e [avaliacao-ner-dados-e-benchmark.md](avaliacao-ner-dados-e-benchmark.md) (política de dados e protocolo). Idioma: pt-BR; commits em inglês (Conventional Commits).

## O desafio

Anonimizar nomes de pessoas em notas SOAP **sem perder nomes** (recall) e **sem mascarar o que não é nome** (falsos positivos). O recall já está perto do teto dos modelos testados; o que falta é **cortar os falsos positivos sem perder recall**. Falso positivo não é risco de segurança: custa utilidade do texto (palavras mascaradas) e, no MCP e no `deid`, a qualidade do que o agente lê.

## Onde chegamos

**Gabarito humano v1:** 77 nomes em 61 textos reais (52 no Subjetivo), confirmados pelo autor. Revisão: lista 1 (189 menções) e lista 2 (80 candidatos rejeitados pelo 35B: 0 eram nome) inteiras; lista 3 (textos sem nome) com 20 de 90 revisados e 70 **declarados sem nome pelo autor, sem revisão individual**.

| Configuração (filtro de siglas aplicado) | Recall | Falsos positivos | Precisão | Memória (pico) |
| --- | ---: | ---: | ---: | ---: |
| BERTimbau-large | 85,7% (66/77) | **26** | **73%** | ~380 MB |
| BERT + NoHarm (duas passagens) | **93,5% (72/77)** | 96 | 44% | ~0,7 GB (estimado) |
| BERT + NoHarm + dicionário do registro | 94,8% (73/77) | 123 | n/d | idem |
| BERT + anonimato + NoHarm + dicionário | 96,1% (74/77) | 212 | n/d | ~735 MB |
| LLM Qwen4-35B (só no Mac) | 94,8% (teto, viés a favor) | 9 | 89% | ~22 GB |

Decisões e fatos já fechados:

- **O filtro de siglas** (descartar token único em CAIXA ALTA de até 5 letras) tirou 85% dos falsos positivos do BERT sem custo de recall (177 para 26). Siglas confirmadas como não-nome: HV, HF, HP, HPS, IS, LOTE, DM, HAS, USG, CA, MMG, MAPA e A.P.A.
- **O NoHarm não é subconjunto** dos outros: acerta 3 nomes que ninguém mais acerta. **A dupla BERT + NoHarm é a melhor relação** (+6 nomes sobre o BERT sozinho por +70 falsos positivos). A terceira passagem (anonimato) dá +1 nome por +89 falsos positivos: descartada.
- **Qwen 35B e qualquer LLM local não servem à requisição na VPS** (12 vCPUs, ~10 GB livres de 48 GB, sem Apple Silicon). Ficam para a réplica `deid` e a rotulagem em lote.
- Nenhuma combinação de NER comprova o critério do roadmap (recall >= 0,98). Quatro nomes (2 de parente, 1 de paciente, 1 de "outro") nenhum dos três modelos acerta.

## Perfil dos falsos positivos que sobram (BERT + NoHarm + filtro de siglas)

96 falsos positivos: **27 verificados pelo autor e 69 não revisados** (na amostra revisada dos rejeitados, 0 de 80 eram nome; por isso os não revisados contam como falsos).

| Eixo | Distribuição |
| --- | --- |
| Quem marcou | **só NoHarm 70**, só BERT 24, os dois 2 |
| Forma | 1 palavra capitalizada 68, várias palavras capitalizadas 19, CAIXA ALTA > 5 letras 6, minúscula 2, com dígito 1 |
| Seção do texto | Subjetivo 36, **Plano 23**, Objetivo 16, Avaliação 12, narrativa 9 (**60 fora do Subjetivo**) |
| Tamanho | 1 token 72, 2 ou mais tokens 24 |
| Pista de nome logo antes ("Dr.", "seu", "filha"...) | 0 de 96 (a regex de pista nunca disparou nos falsos positivos) |

Contraponto: dos 77 nomes confirmados, **16 estão fora do Subjetivo** (Objetivo 5, Plano 4, Avaliação 4, narrativa 3). Restringir o NER ao Subjetivo cortaria ~62% dos falsos positivos e **custaria 21% dos nomes**: não é aceitável sozinho.

## O que falta para terminar os testes (em ordem recomendada)

Critério de sucesso **proposto** (o autor confirma): manter **pelo menos 72 de 77 nomes (93%)** e levar os falsos positivos da dupla de 96 para **50 ou menos** (precisão >= ~60%), com zero epônimos da lista de exceções mascarados. Medir sempre com e sem dicionário do registro.

1. **Auditar os 69 falsos positivos não revisados.** Gerar uma segunda página de revisão (a de `build_review.py` serve de modelo) só com eles e com os 28 trechos do dicionário do registro que não são nome confirmado. Dois ganhos: confirma a taxa real de falsos positivos e pode achar **nomes que o gabarito não tinha** (aumenta o recall e o 77). Os que o autor recusar alimentam o léxico (passo 3).
2. **Limiares de confiança.** Hoje o BERT e o anonimato usam o rótulo de maior probabilidade (argmax), sem limiar; o NoHarm já corta em 0,65. Extrair a probabilidade por trecho, traçar a curva recall x falsos positivos por modelo e escolher o limiar. Hipótese: os falsos positivos têm confiança menor que os acertos. Custo baixo.
3. **Léxico de exceções além das siglas.** Termos clínicos capitalizados, medicamentos e marcas, epônimos, instituições e cidades. Construir a partir da auditoria do passo 1 **e** de um filtro por frequência no corpus: palavra capitalizada que aparece em muitos prontuários diferentes (termo clínico) é improvável como nome de acompanhante, que é raro e específico de um paciente. Hipótese a testar: documento-frequência entre pacientes separa bem termo clínico de nome. Cuidado com nomes que também são palavras comuns (Luz, Paz).
4. **Regras por seção e por pista fora do Subjetivo.** 60 de 96 falsos positivos estão fora do Subjetivo, mas 16 nomes também. Testar: fora do Subjetivo, aceitar o trecho só se **os dois modelos concordarem** (hoje só 2 de 96 falsos positivos foram marcados pelos dois) ou se houver pista de nome. Antes, medir a taxa de pista entre os **nomes** confirmados (não foi medida; entre os falsos positivos é 0%).
5. **Classificador leve de segunda etapa** (só se 2 a 4 não bastarem): regressão logística ou árvore sobre forma, seção, quem marcou, confiança, frequência no corpus e pista. Com 77 positivos há risco de sobreajuste: **exige o conjunto de teste v2** e validação cruzada.
6. **Conjunto de teste separado (v2).** ~100 textos de **outro período**, sorteados, revisados por inteiro e congelados (SHA-256). O filtro de siglas e tudo que for afinado nos passos 2 a 5 foi escolhido olhando o v1: o número no v1 é otimista. É o que valida o resultado final.
7. **Revisão individual das 70 da lista 3** (hoje só declaradas sem nome) ou ampliar a amostra, para fechar o teto de nomes não levantados (até ~45 de 1107 textos com IC de 95%).
8. **Produção.** Medir **latência e memória da dupla na VPS**, com notas de ~4 mil caracteres (hoje só em CPU de Mac; alvo do roadmap: p95 < 500 ms). Decidir o **runtime**: BERT roda com `onnxruntime` e o `tokenizers`, que têm binding para Node; **o NoHarm é runtime em Python** (`anony_onnx_runtime.py`, com `segtok` e `nltk`), então ou entra como serviço auxiliar no compose (o repositório dele tem um serviço FastAPI) ou se porta a tokenização para TypeScript, que não é trivial. É a maior dúvida de engenharia da dupla.
9. **Decisão e registro.** Camada NER da 0.4 (modelos, filtros, limiares, lista de exceções), custo e limites, num ticket do GitHub **sem conteúdo clínico**; atualizar `ner-spike-nomes.md` e o roadmap.

## Como retomar

**Ambiente.** Tudo fora do repositório em `~/Desktop/Development/fhir-soap-record-local/ner-spike/`: `./.venv/bin/python` (onnxruntime, tokenizers, numpy, psycopg, segtok, nltk). **Sempre** `env -u PYTHONPATH` (o terminal do Hermes herda um `PYTHONPATH` do Python 3.14 que quebra o `numpy`).

**Dados privados** (texto real; modo 700/600; **nunca** commit, nuvem, ticket, memória de agente nem captura de tela): `~/.local/share/soap-ehr-prod-clone/work/`:

| Arquivo | O que é |
| --- | --- |
| `notas.jsonl`, `conhecidos.json` | 1233 textos por seção; nomes de pacientes e contatos |
| `labels_*.jsonl`, `gabarito.jsonl`, `adjudicado.json` | rótulos dos LLMs e gabarito prata (**não reutilize** `adjudicar.py`: o 35B julgando candidato recortado falhou, 2% de precisão) |
| `revisao-decisoes.json`, `revisao-decisoes-v2.json`, `gabarito-humano-v1.jsonl` | revisão humana e o gabarito v1 (imutável; SHA-256 começa com `73e73a8826c7ca53`) |
| `cache_pred_{bertimbau,anonimato,noharm}.json` | previsões em cache (offsets) para não rodar os modelos de novo |
| `revisao.html` | página de revisão (decisões ficam no `localStorage` do navegador do autor) |

**Scripts** (todos imprimem só agregados): `eval_human2.py` (recall com IC, precisão e falsos positivos verificados/prováveis), `venn.py` (sobreposição e duplas), `pipeline_dict.py` (com o dicionário do registro), `perfil_fp.py` (perfil dos falsos positivos), `recall_papel.py`, `measure_models.py` (memória, disco e latência em processo limpo), `build_review.py` e `review_template.html` (páginas de revisão), `check_leak.py` (**rodar antes de commitar qualquer doc**: nenhum nome do gabarito, de paciente ou contato pode aparecer). Pipeline de rotulagem: `extract_real.py`, `label_llm.py`, `build_gold.py`. Corpus sintético: `gen_corpus.py`, `gen_long.py`, `eval_all.py`.

**Serviços locais.** Clone do backup de produção: contêiner `soapehr-prod-clone` (PostgreSQL 17, `127.0.0.1:55437`, `source ~/.local/share/soap-ehr-prod-clone/env.sh`; **apagar só depois da validação do autor**: `docker rm -f soapehr-prod-clone && docker volume rm soapehr-prod-clone-data && rm -rf ~/.local/share/soap-ehr-prod-clone`). oMLX em `http://127.0.0.1:8000/v1` com a chave `omlx-ner-spike` no Keychain (skill `omlx-local-llm`; nunca imprima chaves). O Docker Desktop já travou uma vez (VM somente leitura) e foi reiniciado com autorização.

**Armadilhas.** Aprovações de comando podem expirar em 5 minutos: se um comando for bloqueado, pare e espere "tente novamente", não contorne. Não abra páginas com texto real no navegador do agente com captura de tela (o que o agente vê vai para a nuvem). O `to_plain()` do NoHarm desloca offsets em textos com quebra de linha. Qualquer gabarito derivado das saídas de um detector favorece esse detector.

## Estado do repositório

- Produção em `v0.3.0` (`69b9d71`). Nada deste spike foi para produção.
- Branch `feat/v0.4-vitals-extractor` (outra sessão criou; contém `c8e1a4e` e `d58fd8b`), com os commits de `docs/labs/` (`4559f36`, `37aab41`, `43eb535`, `630e20c` e o deste handoff). Sem push.
- Branch `feat/consultation-prep` (plugin de preparação da consulta e a renumeração do roadmap, 4 commits, sem push, sem merge).
- Não rastreado: `docs/handoff-adri-preparacao-consulta.md` (dispensável; a rotina da Adri o autor resolve com ela).

## Perguntas para o autor

1. Confirma o critério de sucesso (>= 72 de 77 nomes, <= 50 falsos positivos, zero epônimos mascarados)?
2. Prefere medir a dupla na VPS antes de continuar, ou primeiro reduzir os falsos positivos?
3. Para o NoHarm: serviço auxiliar em Python no compose, ou porta para TypeScript?
4. Significado das siglas HF, HV, HPS, HP, IS, LOTE, CA, MMG, MAPA e A.P.A (para o léxico).
