# Spike de NER de nomes (0.4): resultados

Registro do spike que escolhe a camada NER da anonimização (roadmap 0.4, "Anonimização rigorosa"). Este arquivo tem **só métricas e categorias**: nenhum texto, nome ou trecho de prontuário. Os dados, os scripts e os relatórios com texto ficam fora do repositório, na máquina do autor. Como tratamos os dados de avaliação e como comparar novas propostas: [avaliacao-ner-dados-e-benchmark.md](avaliacao-ner-dados-e-benchmark.md).

- Período: 09 a 17/12/2026. Status: **medição concluída com revisão humana (a lista 3 em parte só declarada); decisão final pendente** (ver "Pendências").
- Critério do roadmap: recall de PESSOA >= 0,98 no pipeline completo, zero epônimos removidos, p95 < 500 ms por nota de ~4 mil caracteres **na VPS**, modelo na imagem Docker sem download em runtime.

## Candidatos

| Modelo | Origem | Licença | Forma de uso |
| --- | --- | --- | --- |
| BERTimbau-large NER (int8) | `rchuluc/bertimbau-large-ner-total-onnx` | MIT | ONNX, `onnxruntime` |
| anonimato-ner-ptbr | `inples-tech/anonimato-ner-ptbr` | Apache-2.0 (arquivo no repositório) | ONNX |
| NoHarm anony o1.3 | `https://noharm.ai/anony/noharm-anony-onnx-o1.3.tar.gz` (md5 conferido) | MIT (repositório `noharm-ai/noharm-anony`) | ONNX + `anony_onnx_runtime.py` do pacote |

Fora: `pucpr/*` e `pucpr-br/tempclin*` (CC-BY-NC-4.0, uso não comercial, e nenhum marca PESSOA; ver [spike-pucpr-extraction.md](../spike-pucpr-extraction.md)) e Venturus AnonyMED-BR (sem licença declarada). O pacote do NoHarm **não** está no Hugging Face (só `.bin`): o ONNX vem do site do projeto.

## Parte 1: corpus sintético (teto otimista)

260 fragmentos e 60 notas longas (1,4 a 3,8 mil caracteres), gerados por mim; 1005 nomes nas notas longas. As regras de tratamento e de CAIXA ALTA foram desenhadas **olhando as mesmas categorias do gerador**, então o ganho delas é superestimado.

| Notas longas (sintético) | Recall | Precisão | p95 por nota (CPU de Mac) |
| --- | ---: | ---: | ---: |
| anonimato-ner | 89,6% | 99,0% | 131 ms |
| BERTimbau-large int8 | 84,6% | 97,8% | 168 ms |
| NoHarm o1.3 | 60,9% | 96,5% | 389 ms |
| anonimato + BERTimbau + regras | 95,2% | 97,0% | n/d |

Regras + dicionário do registro (o que a produção faz hoje): 17,6% de recall nos fragmentos.

## Parte 2: texto real (clone do backup de produção)

**Dados.** Backup noturno restaurado num PostgreSQL local (nada de produção foi alterado): 407 composições (291 SOAP e 116 narrativas), 1233 textos por seção (mediana de 281 caracteres, máximo de 2284).

**Gabarito.** Em duas etapas:

1. **Rotulagem por LLM local** (oMLX): Qwen3.5-9B em duas passagens e Qwen4-35B-A3B lendo todos os textos. Cada rótulo foi validado contra o texto, e palavras de parentesco e de papel foram removidas.
2. **Revisão humana pelo autor** (17/12/2026): as 189 menções que chegaram ao gabarito (uma por texto e trecho), cada uma como "é nome de pessoa", "não é" ou "dúvida". Depois o autor revisou também os **80 candidatos rejeitados pelo 35B** (amostra) e **20 de 90 textos sem nome marcado**. Para os **70 textos restantes da lista 3, o autor declarou que nenhum tinha nome, sem revisão individual**; os números os tratam assim.

**Gabarito humano v1:** **77 nomes** (79 ocorrências) em 61 textos; 52 deles no Subjetivo, 3 no Objetivo, 2 em Avaliação, 2 em Plano e 2 em narrativa. 111 menções foram recusadas e 1 ficou como dúvida (fora da conta).

**Resultado das listas 2 e 3:** dos 80 candidatos rejeitados pelo 35B, **0 eram nome** (o 35B não errou na amostra; intervalo de 95% do erro: 0% a 4,6%). Dos 90 textos sem nome marcado, **0 tinham nome faltando** (20 revisados individualmente, teto de 16,1%; com as 70 declaradas, teto de 4,1%, ou seja, até ~45 dos 1107 textos sem nome poderiam ter um nome não levantado).

### Precisão dos rótulos que chegaram à revisão

| Origem do rótulo | Revisadas | Eram nomes | Precisão |
| --- | ---: | ---: | ---: |
| 35B e 9B concordam | 73 | 69 | 96% |
| 35B sozinho | 9 | 4 | 44% |
| Só as duas passagens do 9B | 57 | 3 | 5% |
| "Adjudicado" pelo 35B (julgando o candidato isolado) | 50 | 1 | 2% |

Duas lições. **Duas passagens de um LLM pequeno concordam no erro** (o 9B marca siglas e palavras comuns do mesmo jeito nas duas). E **pedir a um LLM que julgue um candidato recortado do contexto não funciona** (49 de 50 erros), enquanto o mesmo modelo lendo o texto inteiro foi bom (ver abaixo).

### Detectores contra o gabarito humano v1 (77 nomes)

Recall por nome (todas as letras cobertas), com intervalo de confiança de 95% de Wilson. **Falsos positivos** = trechos marcados que não coincidem com nome confirmado: *verificados* (o autor recusou a menção ou o candidato) + *prováveis* (não revisados; na amostra revisada, 0 de 80 eram nome). **Precisão** = trechos certos / (certos + falsos positivos), conservadora.

| Detector | Recall | IC 95% | Falsos positivos (verificados + prováveis) | Precisão |
| --- | ---: | --- | ---: | ---: |
| BERTimbau-large | 85,7% (66/77) | 76% a 92% | 177 (76 + 101) | 28% |
| BERTimbau-large + filtro de siglas (1) | 85,7% | 76% a 92% | **26** (8 + 18) | **73%** |
| anonimato-ner | 75,3% (58/77) | 65% a 84% | 149 (65 + 84) | 32% |
| anonimato-ner + filtro de siglas | 75,3% | 65% a 84% | 99 (32 + 67) | 42% |
| NoHarm o1.3 | 75,3% (58/77) | 65% a 84% | 95 (40 + 55) | 43% |
| NoHarm o1.3 + filtro de siglas | 75,3% | 65% a 84% | 72 (20 + 52) | 50% |
| BERTimbau + anonimato + filtro de siglas | 90,9% (70/77) | 82% a 96% | 117 (35 + 82) | 39% |
| 3 modelos de NER + filtro de siglas | 94,8% (73/77) | 87% a 98% | 185 (54 + 131) | 29% |
| LLM Qwen3.5-9B, texto inteiro, passagem A / B (2) | 93,5% / 89,6% | 86% a 97% / 81% a 95% | 254 / 224 | 22% / 25% |
| LLM Qwen4-35B-A3B, texto inteiro (2) | 94,8% (73/77) | 87% a 98% | **9** (8 + 1) | **89%** |
| Dicionário do registro (o que a produção faz hoje) | ~6% a 8% (3) | n/d | n/d | n/d |

(1) Filtro: descartar token único em CAIXA ALTA de até 5 letras. Neste corpus não custou recall e tirou 85% dos falsos positivos do BERTimbau. Um filtro por léxico exato das siglas confirmadas foi pior (36 em vez de 26).
(2) **Viés a favor dos LLMs só no recall:** o gabarito nasceu das saídas deles, então o recall mostra um teto. A **precisão do 35B é real**: todas as menções que ele levantou passaram pela revisão humana.
(3) Vem de uma medição anterior (gabarito prata) e não foi refeito no gabarito humano.

**Recall por papel** (gabarito humano v1, 77 nomes; papel atribuído pelo LLM que levantou a menção):

| Detector | Parente (37) | Paciente (12) | Outro (9) | Acompanhante (8) | Profissional (8) | Apelido (2) | Total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| NoHarm o1.3 | 32 | 9 | 8 | 6 | **1** | 2 | 58/77 |
| BERTimbau-large | 35 | 7 | 8 | 8 | **8** | 0 | 66/77 |
| anonimato-ner | 31 | 8 | 7 | 8 | **1** | 2 | 58/77 |
| 3 modelos de NER | 35 | 11 | 8 | 8 | 8 | 2 | 73/77 |
| LLM 35B (viés a favor) | 35 | 12 | 8 | 8 | 8 | 2 | 73/77 |

(1 nome "adjudicado" ficou fora das colunas e conta só no total.) O NoHarm e o `anonimato-ner` quase não reconhecem **profissionais** ("Dr. X" e afins); o BERTimbau acerta todos. Em apelidos há só 2 casos, sem conclusão; no sintético o NoHarm errou todos (0/106).

**Latência e custo.** Modelos de NER em CPU de Mac: p95 de 50 a 95 ms por texto curto (não é a VPS). LLMs no oMLX: Qwen3.5-9B ~1,3 s por texto em vazão (4 requisições em paralelo, 5,8 GB); Qwen4-35B-A3B ~0,9 s por texto em vazão (2 em paralelo, ~22 GB, com parte dos pesos lida do SSD). Servem para rotulagem em lote e para a réplica `deid`, não para o caminho de uma requisição na VPS.

### Benefício e custo, lado a lado

Memória, disco e latência medidos com **cada modelo sozinho num processo limpo** (`onnxruntime` em CPU, as 1233 notas reais, após um aquecimento), num Mac, **não na VPS**. "Memória" é o RSS do processo, que inclui ~50 MB de base do Python; o pico depois das 1233 notas é o número que importa para dimensionar. Latência por texto (mediana de 281 caracteres, p95 de 1008, máximo de 2284).

| Detector | Recall | Falsos positivos | Precisão | Disco | Memória (pico) | p50 / p95, 1 thread | p50 / p95, 4 threads |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| BERTimbau-large + filtro de siglas | 85,7% | 26 | 73% | 104 MB | ~380 MB | 48 / 202 ms | 17 / 64 ms |
| anonimato-ner + filtro | 75,3% | 99 | 42% | 104 MB | ~410 MB | 27 / 113 ms | 13 / 48 ms |
| NoHarm o1.3 + filtro | 75,3% | 72 | 50% | 64 MB | ~355 MB | 15 / 114 ms | 10 / 72 ms |
| **BERT + NoHarm** + filtro | **93,5%** | 96 | 44% | 168 MB | ~0,7 GB (estimado, 1 processo) | ~63 / ~315 ms (soma) | ~27 / ~135 ms (soma) |
| BERT + anonimato + filtro | 90,9% | 117 | 39% | 208 MB | ~0,75 GB (estimado) | ~75 / ~315 ms (soma) | ~30 / ~110 ms (soma) |
| 3 modelos + filtro | 94,8% | 185 | 29% | 272 MB | ~735 MB (medido, 1 processo) | ~90 / ~430 ms (soma) | ~40 / ~185 ms (soma) |
| LLM Qwen3.5-9B (oMLX) | 93,5% (A) | 254 | 22% | 6 GB | 5,7 GB | ~5 s por requisição (1,3 s em vazão) | n/a |
| **LLM Qwen4-35B-A3B (oMLX)** | 94,8% (teto) | **9** | **89%** | **35 GB** | **~22 GB** (parte dos pesos no SSD, ~2,5x mais lento) | ~1,9 s por requisição (0,9 s em vazão) | n/a |

As linhas de duas ou três passagens somam as medianas e os p95 dos modelos (o p95 real da soma é menor ou igual); a memória delas é estimada pela soma menos a base do Python, exceto a dos 3 modelos, que foi medida. O recall do LLM tem viés a favor (o gabarito nasceu das saídas dele); a precisão dele é real.

**A VPS (leitura em 17/12/2026):** 12 vCPUs AMD EPYC, 48 GB de RAM com ~10 GB disponíveis na hora (37,7 GB em uso por outros serviços), carga média de ~4,7; o contêiner do `soap-ehr` usa ~100 MB. **O Qwen 35B (22 GB) não cabe nem em memória**, e o oMLX/MLX só roda em Apple Silicon: nenhum LLM local deste porte serve ao caminho da requisição na VPS. Eles ficam para a rotulagem em lote e para a réplica `deid`, no Mac. Os modelos de NER (~0,4 GB cada) cabem com folga, mas a latência na VPS **não foi medida**: o Mac é mais rápido que um vCPU compartilhado.

### O NoHarm é subconjunto dos outros? Não, e quanto ele acrescenta

Dos 77 nomes, o NoHarm acerta 58; **55 também são acertados por BERT ou anonimato e 3 só por ele** (todos do papel "paciente"). Sobreposição: os 3 modelos juntos acertam 48; só BERT 8; só anonimato 1; só NoHarm 3; BERT e anonimato sem o NoHarm 6; outras sobreposições 7; **nenhum dos três 4** (parente 2, paciente 1, outro 1), que são o limite de qualquer combinação de NER.

| Configuração (com filtro de siglas) | Recall | Falsos positivos | Precisão | Com o dicionário do registro |
| --- | ---: | ---: | ---: | ---: |
| BERT | 85,7% (66/77) | 26 | 73% | 88,3% (68), 53 FP |
| BERT + anonimato | 90,9% (70/77) | 117 | 39% | 93,5% (72), 144 FP |
| **BERT + NoHarm** | **93,5% (72/77)** | 96 | 44% | **94,8% (73), 123 FP** |
| anonimato + NoHarm | 84,4% (65/77) | 168 | 31% | 85,7% (66), 195 FP |
| BERT + anonimato + NoHarm | 94,8% (73/77) | 185 | 29% | 96,1% (74), 212 FP |

- **Duas passagens (BERT + NoHarm) valem a pena:** +6 nomes sobre o BERT sozinho (+7,8 pontos) por +70 falsos positivos e +64 MB de disco. É melhor que BERT + anonimato (+4 nomes por +91 falsos positivos), porque o NoHarm tem menos falsos positivos e cobre o que o BERT erra.
- **A terceira passagem (anonimato) é cara para o ganho:** +1 nome (72 para 73; 73 para 74 com o dicionário) por +89 falsos positivos, ~0,4 GB e ~13 a 27 ms por texto.
- O **dicionário do registro** (que a produção já tem) sozinho acerta 11/77 (14%) e acrescenta 1 a 2 nomes às combinações; combinado, BERT + NoHarm + dicionário fecha 94,8%.
- Falsos positivos custam utilidade do texto (palavras mascaradas), não segurança. Com 96 em 1233 textos (~0,08 por texto), é um custo aceitável; vale reavaliar se a lista de exceções os reduzir.
- Intervalos de confiança de 77 nomes se sobrepõem (±8 a 10 pontos): o ganho é de direção segura (a união nunca perde nomes), mas o tamanho exato é incerto.

### O que aprendemos

1. **O corpus sintético enganava.** O recall caiu de ~95% (sintético, com regras) para 76% a 95% em texto real, conforme o detector.
2. **O dicionário do registro quase não protege.** Quem aparece no texto é acompanhante, parente e profissional, não o paciente nem os contatos cadastrados.
3. **Nomes ficam no Subjetivo:** 52 de 61 textos com nome.
4. **O principal falso positivo dos NER são siglas médicas em CAIXA ALTA.** Das menções recusadas, 96 eram siglas (13 distintas). Léxico confirmado: HV, HF, HP, HPS, IS, LOTE, DM, HAS, USG, CA, MMG, MAPA e A.P.A. O filtro genérico (até 5 letras) cobre quase tudo sem custo de recall neste corpus.
5. **O 35B lendo o texto inteiro é o melhor detector medido** (recall de 94,8% com precisão real de 89%), e as rejeições dele foram corretas em 80 de 80 na amostra revisada. Pesa ~22 GB e leva ~0,9 s por texto em vazão: serve à rotulagem em lote e à réplica `deid`, não ao caminho de uma requisição.
6. **NoHarm e anonimato-ner não superam o BERTimbau-large.** O NoHarm, pensado para documento inteiro, também erra profissionais (1 de 8 no real) e, no sintético, apelidos.
7. **Armadilhas de método** (viraram a skill `clinical-text-deid-evaluation`):
   - o `to_plain()` do pacote do NoHarm insere ". " antes de cada quebra de linha e desloca os offsets; sem mapear de volta, o recall parece 16% em vez de ~61% no sintético;
   - a votação entre passagens do mesmo LLM pequeno não detecta o erro sistemático dele;
   - candidatos recortados do contexto confundem o LLM; leia o texto inteiro;
   - qualquer gabarito derivado das saídas de um detector favorece esse detector.

### Limites (não escondemos)

- Revisão humana **quase completa**: listas 1 e 2 inteiras; na lista 3, 20 de 90 revisados e 70 **declarados sem nome pelo autor, sem revisão individual**. O recall vale **contra os nomes que os detectores e os LLMs levantaram**; com 0 de 90 textos sem nome faltando, o teto de textos com nome não levantado é de 4,1% (até ~45 de 1107), então o recall real pode ser menor.
- 77 nomes: o intervalo de confiança é largo (cerca de ±8 a 10 pontos).
- Um único prontuário (do próprio autor, atenção primária), um período.
- Latência em CPU de Mac com textos curtos; falta a VPS e notas de ~4 mil caracteres.
- Nenhuma combinação de NER atinge 0,98 de forma comprovada: a melhor (3 modelos + filtro de siglas) tem estimativa de 94,8%, com 185 alarmes.

## Pendências

1. Revisar individualmente as 70 do conjunto de textos sem nome que hoje só foram declaradas sem nome, ou ampliar a amostra, para fechar o teto de nomes não levantados.
2. Lista de exceções (epônimos, marcas, instituições) e regras de tratamento ("seu", "dona", "tia") testadas **no texto real**.
3. Medir latência e memória na VPS, com notas longas.
4. Benchmark de novas propostas no mesmo gabarito (ver o documento de avaliação).
5. Decisão: modelo(s), filtro de siglas, se o NER roda só no Subjetivo e se um LLM local entra na réplica `deid`; registrar no ticket da 0.4 (só métricas e licenças).

## Reprodução

Scripts, corpus sintético e relatórios HTML ficam fora do repositório (`~/Desktop/Development/fhir-soap-record-local/ner-spike/`). O texto real, os rótulos e o gabarito humano ficam apenas em `~/.local/share/soap-ehr-prod-clone/work/` (modo 700), nunca versionados. Receita e regras de privacidade: skill `clinical-text-deid-evaluation`.
