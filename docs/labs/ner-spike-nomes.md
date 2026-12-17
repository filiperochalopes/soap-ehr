# Spike de NER de nomes (0.4): resultados

Registro do spike que escolhe a camada NER da anonimização (roadmap 0.4, "Anonimização rigorosa"). Este arquivo tem **só métricas e categorias**: nenhum texto, nome ou trecho de prontuário. Os dados, os scripts e os relatórios com texto ficam fora do repositório, na máquina do autor.

- Período: 09 a 16/12/2026. Status: **medição concluída, decisão final pendente** (ver "Pendências").
- Critério do roadmap: recall de PESSOA >= 0,98 no pipeline completo, zero epônimos removidos, p95 < 500 ms por nota de ~4 mil caracteres **na VPS**, modelo na imagem Docker sem download em runtime.

## Candidatos

| Modelo | Origem | Licença | Forma de uso |
| --- | --- | --- | --- |
| BERTimbau-large NER (int8) | `rchuluc/bertimbau-large-ner-total-onnx` | MIT | ONNX, `onnxruntime` |
| anonimato-ner-ptbr | `inples-tech/anonimato-ner-ptbr` | Apache-2.0 (arquivo no repositório) | ONNX |
| NoHarm anony o1.3 | `https://noharm.ai/anony/noharm-anony-onnx-o1.3.tar.gz` (md5 conferido) | MIT (repositório `noharm-ai/noharm-anony`) | ONNX + `anony_onnx_runtime.py` do pacote |

Fora: `pucpr/*`, `pucpr-br/tempclin*` e Venturus AnonyMED-BR (sem licença declarada). O pacote do NoHarm **não** está no Hugging Face (só `.bin`): o ONNX vem do site do projeto.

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

**Método.** Backup noturno restaurado num PostgreSQL local (nada de produção foi alterado), 407 composições (291 SOAP e 116 narrativas), 1233 textos por seção. Gabarito **prata**, sem anotação manual:

1. Qwen3.5-9B (local, oMLX) rotulou cada texto em duas passagens com prompts diferentes.
2. Qwen4-35B-A3B (local) rotulou todos os textos e foi o juiz principal.
3. Cada rótulo foi validado contra o texto (tem de existir literalmente); palavras de parentesco e de papel ("filha", "mãe", "médico") foram removidas.
4. O 35B adjudicou os 353 candidatos que os modelos de NER marcaram e o gabarito não tinha: 50 eram nomes, 303 não.

**Gabarito estrito** (o confiável): 83 menções confirmadas pelo 35B, em 83 textos, 81 deles no Subjetivo. Por papel: parente 36, paciente 15, outro 12, acompanhante 9, profissional 8, apelido 3. O gabarito "principal" tinha mais 58 menções só concordadas pelas duas passagens do 9B; **49 delas eram siglas curtas em CAIXA ALTA** (até 3 letras), ou seja, ruído. Foram descartadas na versão estrita.

| Modelo (gabarito estrito, 83 menções) | Recall | Falsos positivos | Precisão |
| --- | ---: | ---: | ---: |
| Dicionário do registro (nome do paciente e dos contatos) | ~6% a 8% (1) | n/d | n/d |
| BERTimbau-large | 81,9% | 161 | 35% |
| BERTimbau-large + filtro de siglas (2) | 79,5% | 28 | 71% |
| anonimato-ner | 73,5% | 168 | 49% |
| NoHarm o1.3 | 69,9% | 77 | 54% |
| BERTimbau + anonimato + filtro de siglas | 85,5% | 148 | 58% |
| União dos 3 modelos | 90,4% | 406 | 45% |
| União dos 3 modelos + filtro de siglas | 89,2% | 221 | 55% |

(1) Medido no gabarito principal com os nomes adjudicados; não refeito no estrito. (2) Filtro: descartar token único em CAIXA ALTA de até 5 letras.

Recall por papel (BERTimbau-large, estrito): acompanhante 9/9, profissional 8/8, parente 33/36, paciente 10/15, outro 8/12, apelido 0/3. O `anonimato-ner` e o NoHarm erram os profissionais (1/8).

Latência (CPU de Mac, textos curtos, mediana 281 caracteres): p95 de 50 a 95 ms por texto. **Não é a VPS.**

## O que aprendemos

1. **O corpus sintético enganava.** O recall caiu de ~95% (sintético, com regras) para ~80% a 90% em texto real, e os falsos positivos dispararam.
2. **O dicionário do registro quase não protege.** O nome do paciente e dos contatos raramente é o nome que aparece; quem aparece é acompanhante, parente e profissional. É o buraco que o NER fecha.
3. **Nomes ficam no Subjetivo**: 81 dos 83 textos com nome. O Objetivo, o Avaliação e o Plano quase não têm.
4. **Os falsos positivos são siglas médicas em CAIXA ALTA** (114 de 134 no BERTimbau, quase todas no Subjetivo) e, no `anonimato-ner`, termos do Objetivo (81 casos). O filtro de siglas tira ~83% dos falsos positivos do BERTimbau por ~2,4 pontos de recall.
5. **NoHarm não é melhor.** Foi desenhado para documento inteiro, mas nem lendo a nota inteira superou os outros; erra apelidos e profissionais.
6. **Armadilhas de método** (viraram a skill `clinical-text-deid-evaluation`):
   - o `to_plain()` do pacote do NoHarm insere ". " antes de cada quebra de linha e desloca os offsets; sem mapear de volta, o recall parece 16% em vez de ~61%;
   - o LLM pequeno marca palavras de parentesco e siglas como nomes, e a votação entre duas passagens **concorda no erro**; um juiz maior e um filtro determinístico são necessários;
   - a adjudicação de candidatos dos próprios modelos é **circular** para o recall (acerto por construção); o recall honesto é contra o gabarito independente.

## Limites (não escondemos)

- Gabarito prata, de LLM, **sem revisão humana** (prevista, não feita). Com 83 menções, o intervalo de confiança do recall é largo (cerca de +-8 pontos).
- Um único prontuário (do próprio autor, perfil de atenção primária), um período.
- Latência medida na CPU de um Mac, com textos curtos; falta a VPS e notas de ~4 mil caracteres.
- Nenhuma combinação atinge 0,98. A melhor em recall (união dos 3) fica em ~90% e custa muita precisão.

## Pendências

1. Revisão humana por amostragem do gabarito (discordâncias, apelidos e "outro") antes de fixar números.
2. Lista de exceções (epônimos, marcas, instituições) e regras de tratamento ("seu", "dona", "tia") testadas **no texto real**, não só no sintético.
3. Medir latência e memória na VPS, com notas longas.
4. Decisão: modelo(s), filtro de siglas e se o NER roda só no Subjetivo; registrar no ticket da 0.4 (só métricas e licenças).

## Reprodução

Scripts, corpus sintético e relatórios HTML ficam fora do repositório (`~/Desktop/Development/fhir-soap-record-local/ner-spike/`). O texto real e os rótulos ficam apenas em `~/.local/share/soap-ehr-prod-clone/work/` (modo 700), nunca versionados. Receita e regras de privacidade: skill `clinical-text-deid-evaluation`.
