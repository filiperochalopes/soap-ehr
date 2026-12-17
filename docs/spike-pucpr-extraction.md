# Sondagem: os NER clínicos da PUCPR substituem as regras de sinais vitais?

Executada em 15/12/2026. Resposta curta: **não**. O `quantitative` localiza números com unidade, mas não diz o que são; o `laboratory` localiza a região dos exames, mas não separa analito e valor. Nenhum dos dois dá valor, unidade ou código. A decisão de manter as regras (`regex-vitals@1`, ticket #12) para PA e peso continua de pé.

## O que foi testado

| Item | Valor |
| --- | --- |
| Modelos | `pucpr/clinicalnerpt-quantitative` (rev. `ec7cd6a`), `pucpr/clinicalnerpt-laboratory` (rev. `2f88a97`) |
| Licença nos cards | CC-BY-NC-4.0 (uso não comercial) |
| Rótulos | só `B/I-QuantitativeConcept` e `B/I-LaboratoryOrTestResult`; sem tipo de medida |
| Execução | PyTorch fp32 em CPU (Apple Silicon), janelas de até 512 tokens, um passe por texto |
| Corpus | 20 textos **sintéticos** escritos à mão: 12 de Objetivo (14 medidas de PA e peso, 4 textos que não devem gerar medida), 5 de exames e 3 frases de exemplo dos próprios cards |
| Gabarito de sinais vitais | as posições devolvidas por `extractVitals` (as regras) |
| Gabarito de exames | 23 menções anotadas à mão |
| Código e saídas | fora do repositório, em `fhir-soap-record-local/ner-spike/pucpr-probe/` (`corpus.json`, `probe.py`, `result.json`) |

## Resultados

| | `quantitative` | `laboratory` |
| --- | ---: | ---: |
| Valores de PA e peso cobertos (14 medidas) | 14 de 14 por leitura dos trechos; 11 de 14 com pelo menos 50% do trecho completo, porque o rótulo ("PA", "peso") nunca é marcado | 0 de 14 |
| Menções de exame cobertas (23) | 0 de 23 | 23 de 23 |
| Marcou algo onde não devia | "4 kg" em "perda de peso de 4 kg", "90 kg" em "sobrepeso 90 kg", "93 mmHg" em "PAM 93 mmHg"; também FC, SpO₂, glicemia, temperatura, altura e perímetro cefálico | glicemia capilar, temperatura e perímetro cefálico (não são exame de laboratório); nada em "Solicito hemograma e TSH" |
| Latência por texto curto (p50 / p95) | 14 ms / 17 ms | 15 ms / 39 ms |

### Leitura

1. **`quantitative` não diz o que mediu.** O mesmo rótulo cobre PA, peso, FC, SpO₂, temperatura e altura. O tipo ("é pressão arterial") continua dependendo de regra. Ele também não separa os casos que as regras rejeitam de propósito (perda de peso, sobrepeso, PAM).
2. **Os trechos vêm fragmentados**: "130", "x", "85 mmHg" em três pedaços; "745" e "0 g" em dois. Reconstruir valor e unidade exigiria o mesmo parser que as regras já têm.
3. **`laboratory` localiza a região, não os exames.** A linha "Hb 13,2 g/dL Ht 40% Glicose 98 mg/dL ..." foi marcada quase inteira, mas com cortes no meio de palavras ("Gli" e "cos", "HbA" e "1") e emendando exames vizinhos. Não há analito, valor e unidade separados, nem código LOINC. Ele não resolve a fase de exames (D4.3) por si só.
4. **Licença.** CC-BY-NC-4.0 proíbe uso comercial. Se o sistema for oferecido a terceiros ou usado numa prática paga, não pode ir para a imagem sem decisão do autor e, se for o caso, revisão jurídica.
5. **Domínio.** O treino é de notas hospitalares (SemClinBr). As nossas são de atenção primária.

## Limites desta sondagem

- Corpus pequeno e escrito pelo mesmo autor das regras, com uma execução por modelo. Os números de cobertura de PA e peso foram conferidos por leitura dos trechos, não por um script de pontuação.
- Os trechos são os de token, sem expandir para a palavra inteira; isso agrava a fragmentação.
- Nenhum texto real foi usado. Não foram testados `sign`, `finding`, `disorder`, `tempclin-*` nem versões quantizadas ou em ONNX.
- A latência vale como ordem de grandeza, não para a VPS.

## Consequências para a 0.4

- Sinais vitais seguem por regras. Altura, FC, SpO₂ e HGT também têm forma regular e seguem o mesmo caminho.
- Exames laboratoriais (D4.3): o candidato é um LLM local sobre texto **anonimizado**, não esses NER. O `laboratory` só valeria como filtro barato antes do LLM, o que não compensa a licença e o modelo extra sem medida de ganho.
- Nenhum modelo da PUCPR ajuda no NER de nomes de pessoas (os tipos são clínicos).
