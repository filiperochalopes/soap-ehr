# 01 · Experimentos antes da integração

[Plano e estado](ner-00-plano.md) · [Método e política de dados](avaliacao-ner-dados-e-benchmark.md) · [Resultados do spike](ner-spike-nomes.md). Só métricas e categorias.

Ensaios com texto real rodam só no Mac, por quem tem autorização. Agente em modelo de nuvem não abre a pasta privada: usa os comandos do laboratório, que só imprimem contagens.

| Ensaio | Pergunta | Estado |
| --- | --- | --- |
| E0 | O benchmark anterior se reproduz? | **Feito em 18/12** |
| E1 | O Infinity serve os dois modelos com os mesmos trechos? | **Inspecionado em 18/12: não serve.** Decidido: serviço próprio no compose do app |
| E2 | O que são, de fato, os alarmes e os nomes perdidos? | **Alarmes auditados em 18/12 (69 de 69 não eram nome)**; faltam os nomes perdidos |
| E3 | Quanto o cadastro melhorado recupera sozinho? | A fazer |
| E4 | Dá para cortar alarmes sem perder nomes? | **Primeira medida feita em 18/12**; falta fechar |
| E6 | A política escolhida se sustenta em texto que ela nunca viu? | Depois de E2 a E4 |

O antigo E5 (classificador estatístico) saiu da 0.4: com 77 nomes ele decora o conjunto.

## E0 · Controle (feito)

Os comandos `evidence` e `reader-check` do laboratório refazem o controle sempre que alguém mexer em modelo, filtro ou prompt.

| Controle | Resultado em 18/12 |
| --- | --- |
| Os dois modelos reexecutados nos 1.233 textos do v1, contra o cache do spike | 1.233 de 1.233 textos com os mesmos trechos |
| Dupla BERTimbau + NoHarm com filtro de siglas | 72 de 77 nomes na régua do spike, 96 alarmes (27 já recusados na revisão, 69 não revisados) |
| Qwen4 lendo o texto inteiro | 73 de 77 nomes (94,8%; IC de 95%: 87% a 98%) |

**A régua mudou em 18/12, por decisão sua: o tratamento não faz parte do nome.** Em 9 dos 77 nomes, o trecho do gabarito inclui o tratamento ("dona", "Dr."), e a régua do spike exigia cobrir essas letras também.

| Configuração | Régua do spike (com o tratamento) | Régua que vale (só o nome) |
| --- | ---: | ---: |
| BERTimbau + filtro | 66 de 77 | 68 de 77 |
| Dupla + filtro | 72 de 77 | **74 de 77** |

Em 2 dos 5 nomes "perdidos" pela dupla, o nome estava mascarado e só o tratamento tinha ficado de fora. Mascarar o tratamento junto do nome também não conta como erro. O laboratório reporta as duas réguas e decide pela que conta só o nome.

Ainda não refeito: o corpus sintético (260 fragmentos e 60 notas longas) com o pipeline completo, que é onde o critério do roadmap se mede.

## E1 · Infinity: inspecionado, não serve

Inspeção só de leitura na VPS em 18/12/2026: estado dos contêineres, esquema da API e redes. Nenhuma requisição de inferência foi enviada e nada foi alterado.

| | `infinity` | `infinity-v3` |
| --- | --- | --- |
| Imagem | `michaelf34/infinity:latest`, de 16 meses atrás | `ghcr.io/michaelfeil/infinity_v3:cpu-3.0.0` |
| Servidor | `infinity_emb` 0.0.77 (Python), ONNX em CPU | 3.0.0, backend Candle |
| O que serve hoje | 7 modelos de embedding | 1 modelo de embedding |
| Rotas | embeddings, rerank e `/classify` | embed, rerank, tokenize e `/v1/classify` |
| Classificação por token | **Não tem** | **Não tem** no esquema da API |
| Memória | 5,5 GB em uso, sem limite | 2,4 GB em uso, limite de 5 GB |
| Redes Docker | `ai` e `internal` | só `ai` |
| Porta no host | só em `127.0.0.1:8090` | nenhuma |
| Autenticação | nenhuma | nenhuma |

Os dois ficam no mesmo projeto Compose (`/var/www/ai/infinity/`). O contêiner do soap-ehr está nas redes `data`, `internal` e `proxy`: ele resolve o nome `infinity` e não resolve `infinity-v3`. A rede `internal` é compartilhada por 46 contêineres. A VPS é x86_64, com 12 vCPUs e 47 GB de RAM, dos quais ~7 GB livres.

**Veredito: incompatível com o que está instalado.**

- `/classify` e `/v1/classify` devolvem um rótulo para o texto inteiro. Achar o trecho de um nome pede um rótulo por token, e nenhuma das duas versões instaladas tem essa rota.
- Mesmo com a rota, o NoHarm não caberia: ele depende do seu próprio código para dividir frases, montar janelas de contexto e decodificar os rótulos. Um servidor genérico devolveria números crus, e esse código teria de ser reescrito no app.

O que não foi testado: carregar um modelo de classificação por token no Infinity 3. Sem rota para consultá-lo, o teste não mudaria o veredito.

**Decidido em 18/12:** serviço próprio, no `compose.yml` do soap-ehr, embrulhando a classe de referência do laboratório (a que reproduziu 1.233 de 1.233 textos). Continua separado do app e chamado por API. Detalhes de construção em [P1](ner-02-execucao.md). A paridade passa a ser testada entre esse serviço e a execução de referência, com o lote sintético de sempre: nomes acentuados, emoji antes de nome, quebras de linha (inclusive CRLF), nomes na borda de janela e no fim de nota longa, apelidos e negativos. Em nenhum caso a produção recorre ao Mac.

## E2 · Revisão dirigida (precisa de você)

**Feito em 18/12: os 69 alarmes que ninguém tinha revisado.** A página (`auditoria-alarmes-v1.html`, privada) mostrava o texto inteiro da seção com o trecho destacado e não dizia quem marcou. Resultado: **69 de 69 não eram nome**, sem nenhuma dúvida e sem anotação. Pela sua leitura, a maioria é medicamento, planta ou epônimo ("saco de Douglas", "Waaler Rose").

O que isso muda:

- Os 96 alarmes da dupla no v1 estão **todos confirmados**. Antes, 27 estavam.
- Não apareceu nome escondido. Zero em 69 ainda admite até 5,3% (IC de 95%), então não prova que não existam, só que não são muitos.
- A tabela de hipóteses do E4 passa a ter todos os alarmes removidos confirmados como mascaramento indevido.

O que mais falta revisar do v1:

- Os 3 nomes que a dupla perde e os 4 que nenhum dos três modelos acerta. Para cada um, a causa: fora do cadastro, variante de grafia, fronteira, janela, confiança, filtro ou erro do gabarito.
- Os 70 textos "sem nome" que foram declarados em bloco, sem revisão individual.

A revisão corrigida vira uma nova versão de desenvolvimento. O v1 fica intacto para comparação.

## E3 · Cadastro

A produção hoje mascara as palavras inteiras do nome do paciente e dos contatos, já ignorando maiúsculas, acentos e caracteres invisíveis (`app/lib/privacy/scrub.ts`). Comparar isso com um cadastro ampliado: iniciais com sobrenome, abreviações, nome social quando houver e profissionais cadastrados. Medir duas coisas: nomes recuperados e mascaramentos novos de palavras comuns que também são sobrenome. No spike, somar o cadastro atual à dupla recuperou 1 nome e trouxe 27 alarmes: é a linha de base a bater.

## E4 · Árbitro: primeira medida

Medido no gabarito humano v1, partindo da dupla com filtro de siglas (74 de 77 nomes, 96 alarmes, **todos confirmados como mascaramento indevido** depois da auditoria de 18/12). Nenhuma hipótese desfaz uma correspondência com o cadastro nem um trecho precedido de pista de nome ("Dr.", "dona", "filha").

| Hipótese | Alarmes removidos | Nomes perdidos |
| --- | ---: | ---: |
| Ignorar palavra única que aparece capitalizada em 5 ou mais pacientes | 16 | 0 |
| Ignorar o que só o NoHarm marcou com confiança abaixo de 0,95 | 11 | 0 |
| Ignorar o que só o BERTimbau marcou com confiança abaixo de 0,70 | 11 | 0 |
| Ignorar o que só o NoHarm marcou com confiança abaixo de 0,90 | 9 | 0 |
| Ignorar trecho todo em minúsculas ou com dígito | 3 | 0 |
| Ignorar o que só o NoHarm marcou com confiança abaixo de 0,80 | 2 | 0 |
| Ignorar palavra única em CAIXA ALTA com mais de 5 letras | 1 | 0 |
| Fora do Subjetivo, mascarar só se os dois modelos concordam | 60 | **4** |
| Ignorar palavra única capitalizada que só o NoHarm marcou | 53 | **5** |
| Fora do Subjetivo, ignorar o que só o NoHarm marcou | 52 | **3** |
| Ignorar o que só o BERTimbau marcou com confiança abaixo de 0,95 | 24 | **3** |
| Ignorar o que só o BERTimbau marcou com confiança abaixo de 0,85 | 19 | **1** |
| Ignorar trecho seguido de dose | 0 | 0 |
| **Item de lista:** só um modelo marcou e vem depois de vírgula, "e"/"ou" ou dois-pontos | **19** | **0** |
| Epônimo por contexto ("saco de", "doença de", "reação de"...) | 2 | 0 |
| Medicamento por contexto ("iniciar", "em uso de", "tratamento com"...) | 5 | 0 |
| Planta por contexto ("chá de", "banho de", "erva"...) | 0 | 0 |
| Início de frase, só um modelo marcou | 28 | **2** |

O que a tabela diz:

- **Somando as hipóteses que não perdem nomes (10 regras), os alarmes caem de 96 para 43**, com os mesmos 74 nomes (41 com as previsões do contêiner, que é a referência de produção). **A meta intermediária de 50 foi atingida no conjunto de desenvolvimento.** Falta confirmá-la no conjunto de teste separado, e os 5 alarmes novos do contêiner ainda não foram revisados.
- **As regras por seção e por exclusividade são as que mais cortam, e todas perdem nomes.** O atalho "só o Subjetivo importa" custa caro, como o spike já indicava.
- **Frequência entre pacientes e confiança são os dois sinais que funcionam.** São baratos e não dependem de léxico.
- **Contexto de dose não removeu nada** neste conjunto.

Ressalva: as hipóteses foram desenhadas olhando para este mesmo conjunto. Zero perdas em 74 nomes ainda admite até 5% de perda (IC de 95%). É um mapa de onde procurar, não uma política aprovada.

**O que falta no E4, na ordem:**

1. ~~Vocabulário clínico por contexto~~ **Feito em 18/12, com resultado pequeno.** Epônimo, medicamento e planta por contexto não perdem nome, mas só alcançam 7 dos 96 alarmes (2, 5 e 0): a maior parte do que parecia vocabulário clínico não vem depois de um "de" nem de um verbo. Um léxico grande de CID-11 ou CIEL colidiria com nomes de pessoas (ver a curva de frequência abaixo), e a **forma** do alarme resolveu mais do que o vocabulário: ver a seção seguinte. As listas de substantivos e verbos estão comentadas, com o motivo de cada grupo, em `lab_core.py`. A planta fica como hipótese sem efeito, para remedir no conjunto de teste.
2. Testar pistas de nome como **geradoras** de candidatos (recuperar nome que nenhum modelo marcou), não só como proteção.
3. Repetir tudo com o cadastro do E3.

Critério de passagem proposto: manter os 74 nomes que a dupla cobre e chegar a 50 alarmes ou menos, com zero epônimos da suíte mascarados. Se não fechar, registrar o melhor compromisso e trazer a decisão; a meta intermediária não vira liberação. **Atingido no conjunto de desenvolvimento (43 alarmes, 74 nomes)**, com a reserva de que as regras foram desenhadas olhando para ele.

### A forma dos alarmes que sobram (18/12)

Depois das regras baratas sobraram 54 alarmes. Em vez de olhar o conteúdo, olhei a **forma** deles e comparei com a dos 76 nomes confirmados cobertos pela dupla. Só categorias:

| Característica | Alarmes que sobram | Nomes confirmados |
| --- | ---: | ---: |
| Os dois modelos concordam | 4% | **86%** |
| Só o NoHarm marcou | **87%** | 8% |
| Vem depois de vírgula, "e"/"ou" ou dois-pontos | **24%** | **0%** |
| Abre uma frase (depois de ponto) | 31% | 5% |
| Está no Subjetivo | 35% | 82% |

Duas regras saíram daí. **Item de lista** (só um modelo marcou, depois de vírgula, "e"/"ou" ou dois-pontos) tira 19 alarmes sem perder nome: numa nota clínica, a palavra capitalizada depois de vírgula costuma ser o próximo remédio ou exame. **Início de frase com um modelo só** tira 28 alarmes mas perde 2 nomes, então foi rejeitada: um nome pode abrir a frase ("Fulana refere melhora"). A concordância dos dois modelos é o sinal mais forte, mas ela já é o que o filtro "só um modelo" usa, e todas as variações dele perdem de 3 a 5 nomes.

Ressalva da regra de lista: nenhum dos 76 nomes está nessa posição, mas listas de parentes ("os filhos Fulano, Sicrano e Beltrano") existem em notas reais. A regra só vale quando um único modelo marca; se os dois concordam, o nome continua mascarado.

### Frequência no próprio prontuário (18/12)

É um "léxico" que não precisa de fonte externa: palavra única capitalizada que aparece em vários pacientes. Medido no v1, com os 96 alarmes todos confirmados:

| Aparece em pelo menos | Alarmes removidos | Nomes perdidos |
| ---: | ---: | ---: |
| 12 pacientes | 4 | 0 |
| 8 pacientes | 10 | 0 |
| **5 pacientes** | **16** | **0** |
| 4 pacientes | 24 | 2 |
| 3 pacientes | 31 | 2 |
| 2 pacientes | 38 | 5 |

Dos 65 nomes de uma palavra do gabarito, 13 aparecem em 2 ou mais pacientes e 4 em 3 ou mais (nomes de parentes repetidos entre famílias), e nenhum em 5 ou mais. É a colisão que um léxico grande teria, em pequeno: abaixo de 5 pacientes o corte começa a mascarar de menos. A regra de 5 é a única sem perda, e foi escolhida olhando este conjunto.

## E6 · Validação em texto novo

- **De onde vem o conjunto.** O laboratório reserva 1 em cada 3 pacientes (hoje 61 de 195) e nunca lê os textos novos deles. Esses textos, revisados por inteiro por você e sem sugestão automática, formam o conjunto de teste. Ele é congelado por hash antes de qualquer medida.
- **Tamanho.** Conta o número de nomes, não o de textos. Com ~80 nomes a margem é de 8 a 10 pontos, então o conjunto precisa crescer até a margem sustentar a decisão. No ritmo atual isso leva meses: o backup de 18/12 não tinha nenhuma nota depois de 08/12.
- **Regra de uso.** Nenhum limiar é escolhido depois de abrir o teste. Uma segunda tentativa pede outro lote.
- **Portão e informação.** O portão é o critério do roadmap (98% no sintético com o pipeline completo, zero epônimos removidos, p95 de 500 ms na VPS). O recall em texto real é **reportado com o intervalo de confiança e não é portão**: com ~80 nomes o intervalo é largo demais para servir de limite automático. Quem decide liberar é você, olhando os dois.
- **Desempenho na VPS**, com notas sintéticas e autorização: serviço aquecido, sem cache, 1 e 2 requisições simultâneas, nota típica (até ~4 mil caracteres) e página cheia do MCP (20 registros). Vinte aquecimentos e cem medidas por cenário; reportar p50, p95, erros e pico de memória. Parar se degradar o que mais roda no mesmo serviço.

## Registro de cada ensaio

Versão do código e dos modelos (hash), conjunto e denominadores, nomes cobertos (estrito e só o nome), alarmes verificados e não verificados em separado, epônimos, latência e memória quando couber, e o veredito. Nome coberto em parte é falha. Só agregados.
