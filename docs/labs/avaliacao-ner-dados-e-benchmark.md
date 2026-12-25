# Avaliação de NER: dados, léxico de siglas e protocolo de benchmark

Complementa o [spike de NER de nomes](ner-spike-nomes.md). Define **como guardar e usar os dados de avaliação**, o **léxico de siglas** que o autor validou e o **protocolo para comparar novas propostas** no mesmo gabarito. Só métricas e categorias: nenhum texto de prontuário.

## 1. Como tratar os dados de avaliação

O que vale guardar, e onde:

| Ativo | O que é | Pode ir ao repositório? | Onde fica hoje |
| --- | --- | --- | --- |
| **Corpus sintético** | 260 fragmentos e 60 notas longas, gerados por script com semente fixa e nomes disjuntos dos testes | **Sim** (gerador + saída; sem PII) | `ner-spike/` (fora do repositório; a mover quando virar teste de regressão) |
| **Gabarito humano v1** | 77 nomes confirmados pelo autor em 61 textos reais (posições, seção, papel), mais as 111 recusas | **Não** (texto real) | `~/.local/share/soap-ehr-prod-clone/work/gabarito-humano-v1.jsonl`, modo 600, SHA-256 iniciado em `73e73a8826c7ca53` |
| **Decisões da revisão** | JSON exportado da página de revisão (ids, decisão, notas) | **Não** (as notas podem ter nome) | `work/revisao-decisoes.json`, modo 600 |
| **Léxico de siglas** | siglas médicas confirmadas como **não-nome** (seção 2) | **Sim** (sem PII) | este documento; candidato a lista de exceções no módulo de privacidade |
| **Previsões em cache** | saída de cada detector por texto | **Não** (offsets sobre texto real) | `work/cache_pred_*.json` |
| **Gabarito substituído** (proposta) | o v1 com cada nome trocado por um nome sintético | **Só depois de revisão** (ver abaixo) | não existe ainda |

Regras:

1. **O gabarito humano é imutável.** Correções viram uma nova versão (v2), nunca uma edição do v1; o SHA-256 vai nas notas de cada rodada para provar com qual versão se mediu.
2. **Nenhum texto real fora desta máquina**: sem nuvem, ticket, commit, chat com modelo remoto ou memória de agente. O que sai é **agregado** (métricas e categorias) e passa por um **teste automático anti-vazamento**: nenhum nome do gabarito, nenhum nome de paciente ou contato e nenhum identificador (CPF, telefone, e-mail, CNS) pode aparecer no arquivo.
3. **O texto real fica em pasta `700`, fora de iCloud e de repositório.** Sugestão para o longo prazo: guardar o gabarito num volume criptografado (imagem de disco cifrada) com cópia de segurança também cifrada.
4. **Gabarito substituído (opcional).** Trocar cada nome confirmado por um nome sintético de uma lista disjunta preserva o contexto real (estrutura, abreviações, ruído) sem os nomes, e permitiria um benchmark compartilhável. **Ressalva:** o resto do texto (lugares, idades, condições raras, datas) continua identificável; é dado **pseudonimizado**, não anônimo (LGPD, art. 13, §4). Só se compartilha depois de revisão humana do texto restante e de decisão registrada (D4.8 do roadmap).
5. **Não afinar regras no mesmo conjunto em que se mede.** O filtro de siglas e as regras de tratamento foram escolhidos olhando o v1; o número deles no v1 é otimista. Para medir de verdade, é preciso um **conjunto de teste separado**: por exemplo, 100 textos sorteados de **outro período**, revisados por inteiro (todas as menções e a busca de nomes que faltam), congelados como v2.
6. **Revisão feita e o que falta.** Lista 1 (189 menções) e lista 2 (80 candidatos rejeitados pelo 35B: 0 eram nome) inteiras. Lista 3 (textos sem nome): 20 de 90 revisados e 70 **declarados sem nome pelo autor, sem revisão individual**. Com 0 de 90, o teto de textos com nome não levantado é de 4,1% (até ~45 de 1107), então todo recall é um teto até a lista 3 ser revisada por inteiro.

## 2. Léxico de siglas (não são nomes de pessoa)

Siglas e termos que os detectores marcaram como nome e que o autor recusou na revisão. São o principal falso positivo dos modelos de NER: 96 das 111 recusas.

| Sigla | Significado | Recusas |
| --- | --- | ---: |
| LOTE | a confirmar | 32 |
| HV | a confirmar | 17 |
| HF | a confirmar | 14 |
| HP | a confirmar | 10 |
| IS | a confirmar | 10 |
| HPS | a confirmar | 6 |
| DM | diabetes mellitus | (1) |
| HAS | hipertensão arterial sistêmica | 1 (+1 em "DM/HAS") |
| USG | ultrassonografia | 1 |
| BEG | bom estado geral | informada pelo autor |
| CA, MMG, MAPA, A.P.A | a confirmar | 1 cada |

(1) "DM" só apareceu junto de "HAS", como "DM/HAS" (1 recusa). O autor citou HF, HV e HPS como siglas que usa, **sem expandir**: as expansões ficam "a confirmar" até ele indicá-las.

**Uso.** Um filtro genérico, "descartar token único em CAIXA ALTA de até 5 letras", removeu 85% dos alarmes do BERTimbau-large sem custo de recall no v1. O filtro por léxico exato foi pior (mais alarmes), porque as siglas variam. Cuidado: nome em CAIXA ALTA de laudo ou de documento colado também é token em caixa alta; neste corpus não houve caso, mas ele precisa de teste próprio.

## 3. Protocolo de benchmark (para novas propostas)

**Entrada.** Os 1233 textos por seção (`notas.jsonl`) e o gabarito humano versionado.

**Para cada detector:**

1. Gerar as previsões (posições de cada trecho) e **guardar em cache**, junto da latência por texto. Detectores baseados em BERT leem janelas de ~900 caracteres e expandem cada trecho para a palavra inteira.
2. Mapear as posições de volta ao texto original se o detector normaliza o texto (caso do NoHarm).
3. Medir **recall por nome** (todas as letras cobertas) com **intervalo de confiança de Wilson**, separadamente com e sem o filtro de siglas.
4. Reportar os **alarmes sem nome confirmado** como "não verificados", nunca como "falsos positivos", enquanto a revisão for parcial.
5. Separar por seção (Subjetivo concentra os nomes) e por papel (acompanhante, parente, profissional, apelido).
6. Registrar: versão do gabarito (SHA-256), versão e hash do modelo, filtro, data, máquina, memória e latência p50/p95.

**Resultados já medidos** (v1, 77 nomes): ver a tabela em [ner-spike-nomes.md](ner-spike-nomes.md). Resumo: BERTimbau-large + filtro de siglas 85,7% de recall e 73% de precisão; 3 modelos + filtro de siglas 94,8% e 29%; LLM Qwen4-35B-A3B lendo o texto inteiro 94,8% (teto, viés a favor) e 89% de precisão real.

**Candidatos a medir, por prioridade:**

| Proposta | Por quê | Observação |
| --- | --- | --- |
| LLM local menor lendo o **texto inteiro** (Qwen3-8B, gemma-4-e4b) | O 9B chegou a 90% a 94% de recall; um modelo menor pode servir à réplica `deid` | já instalados no oMLX; o gabarito favorece LLMs, então usar o conjunto separado (v2) |
| LLM **verificando os alarmes do NER com o texto inteiro** | O 35B julgando candidato recortado falhou (2% de precisão), mas lendo o texto inteiro teve 89% de precisão e rejeitou certo 80 de 80 | testar com o v2; na prática equivale a usar o LLM sozinho |
| Regras de tratamento ("seu", "dona", "tia", "Dr.") + nome | Funcionavam no sintético, onde foram desenhadas | medir no real antes de usar |
| OpenMed (DeBERTa pequeno) | Candidato leve | precisa de export ONNX; licença a confirmar |
| `pucpr/*` e `pucpr-br/tempclin*` | Só medição local | CC-BY-NC-4.0 (uso não comercial) e nenhum marca PESSOA ([resultado](../spike-pucpr-extraction.md)): **não vão para a imagem** |
| NoHarm em outras versões | o1.3 ficou abaixo | o1.4 do Dockerfile do projeto dá 404 |

**Critério do roadmap** (recall >= 0,98, zero epônimos removidos, p95 < 500 ms por nota na VPS) segue sendo o alvo. Hoje nenhuma proposta o comprova; o melhor ponto (3 modelos + filtro de siglas) tem estimativa de 94,8%, com intervalo de 87% a 98%.

## 4. Próximos passos

1. Revisar individualmente as 70 da lista 3 que hoje só foram declaradas sem nome (fechar o teto de nomes não levantados).
2. Montar o v2: ~100 textos de outro período, sorteados, revisados por inteiro, congelados.
3. Confirmar as expansões das siglas HF, HV, HPS, HP, IS, LOTE, CA, MMG, MAPA e A.P.A.
4. Rodar os candidatos da seção 3 e acrescentar os resultados ao spike.
5. Decidir a camada NER da 0.4 e registrar no ticket (só métricas e licenças).
