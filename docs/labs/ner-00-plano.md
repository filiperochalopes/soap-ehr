# NER de pessoas na 0.4: plano e estado

Ponto de entrada para quem for trabalhar na camada que mascara nomes de pessoas. Atualizado em 18/12/2026. Só métricas e categorias: nenhum texto de prontuário.

Este arquivo não autoriza ler prontuários, acessar a VPS, publicar nem implantar. Cada frente confirma branch, estado e autorização antes de começar.

## As duas rotinas

| | Produção (VPS) | Laboratório (Mac) |
| --- | --- | --- |
| Para que serve | Mascarar nomes antes de qualquer texto sair para um modelo de linguagem | Descobrir onde a camada erra e medir hipóteses de melhoria |
| O que roda | Regras e cadastro no app, mais BERTimbau e NoHarm (ONNX, CPU) num serviço de inferência separado, chamado por API | A mesma dupla, mais o Qwen4 no oMLX como leitor independente |
| Quando | A cada requisição que leva texto para fora | Uma vez por semana, como job do Hermes |
| Depende do outro? | Não. O Mac pode ficar desligado | Só do backup noturno, que ele copia em modo leitura |
| O que produz | Texto protegido, ou bloqueio se a proteção falhar | Relatório de contagens, fila privada de revisão e hipóteses medidas |
| Estado | A construir: [experimentos](ner-01-experimentos.md) e [execução](ner-02-execucao.md) | **No ar desde 18/12/2026**: [laboratório](ner-03-laboratorio.md) |

A única ligação do laboratório com a produção é uma mudança de regra revisada, testada e versionada como qualquer outra. O laboratório não escreve em produção e não troca regra sozinho.

## O que foi simplificado em 18/12

| Antes | Agora | Por quê |
| --- | --- | --- |
| Laboratório em contêiner próprio, com agendador do macOS, um segundo contêiner para os modelos e uma ponte do contêiner até o oMLX | Um job do Hermes sem agente (só script) no perfil `reporter`, com cópia no `filipelopes-bot`. O script roda direto no Mac | O Hermes já dá agenda, trava, histórico, aviso de falha e entrega. Sem contêiner não há ponte para proteger. O isolamento ficou no próprio script: leitor só em loopback, SSH só de leitura, saída só de contagens |
| Sugestões escritas por LLM a partir de grupos de erro | Um catálogo fixo de 13 hipóteses, cada uma medida em dado revisado por humano (nomes perdidos e alarmes removidos) | Sugestão sem número não dá para decidir. E nenhum texto livre precisa sair do Mac |
| Cópia do backup como tarefa manual, a autorizar caso a caso | O próprio job copia o dump noturno, confere o SHA-256, restaura num banco descartável e apaga os dois depois de extrair | Autorizado em 18/12 para a rotina semanal |
| Cinco frentes de agentes | Duas frentes (experimentos; Infinity e app). O laboratório está pronto e a validação independente é um portão, não uma frente | Menos passagens de bastão para um projeto de uma pessoa |
| Controle do benchmark (E0) refeito à mão | Dois comandos do laboratório reproduzem o controle | Já reproduziram: ver abaixo |
| Classificador estatístico (regressão logística) como etapa opcional | Fora da 0.4 | Com 77 nomes ele decora o conjunto. Volta quando o conjunto de teste tiver nomes suficientes |
| Cache de intervalos, fila e pré-processamento assíncrono na primeira entrega | Fora da primeira entrega | São ~400 composições e páginas de até 20 textos. Medir primeiro em lote; o reuso vem com a réplica `deid` |
| Escolher à mão o período e os pacientes do conjunto de teste | Um terço dos pacientes fica reservado por sorteio fixo desde a primeira rodada | O laboratório nunca lê os textos novos deles, então o conjunto de teste se forma sozinho |

O serviço de inferência de produção continua separado do app e chamado por API. Isso não foi simplificado. A inspeção da VPS mostrou que o Infinity instalado não serve para isso; a proposta é um contêiner ONNX dedicado (ver abaixo).

## Controles reproduzidos em 18/12

| Controle | Esperado | Obtido |
| --- | --- | --- |
| Reexecução dos dois modelos nos 1.233 textos do gabarito v1, comparada ao cache do spike | Trechos iguais | 1.233 de 1.233 textos iguais |
| Dupla com filtro de siglas no gabarito humano v1 | 72 de 77 nomes na régua do spike, 96 alarmes, 27 já recusados | 72 de 77, 96 e 27 |
| Qwen4 lendo o texto inteiro, no gabarito humano v1 | 73 de 77 nomes | 73 de 77 (94,8%; IC de 95%: 87% a 98%) |

## Frentes de trabalho

| Frente | Começa por | Entrega | Estado |
| --- | --- | --- | --- |
| A. Experimentos | [E2 a E4](ner-01-experimentos.md), partindo da tabela de hipóteses já medida e da auditoria dos 69 alarmes | Política candidata congelada, com perdas e ganhos por categoria | A fazer |
| B. Serviço de inferência e app | [P1 a P3](ner-02-execucao.md): o serviço próprio no `compose.yml` do app, depois a camada única | Serviço de inferência com paridade provada; depois a camada única no app | A fazer (decidido em 18/12) |
| Laboratório | [Rotina semanal](ner-03-laboratorio.md) | Relatório semanal e fila de revisão | No ar; quem opera é o perfil `reporter` com a skill `soap-ehr-ner-lab` |
| Portão de validação | [E6](ner-01-experimentos.md) e [P5](ner-02-execucao.md) | Decisão de liberar, com o resultado real separado do sintético | Depois de A e B |

A e B podem começar em paralelo. Código de produto só depois de E1 dizer qual serviço de inferência existe e de A congelar a política. Cada frente entrega: base e revisão, versões e hashes, comandos reproduzíveis sem segredo, testes executados e omitidos, resultado agregado, bloqueios e próximo passo.

## O que continua valendo

- **O critério do roadmap** (`docs/roadmap.md`, "Critério de pronto" do NER) é recall de PESSOA de pelo menos 0,98 **no corpus sintético com o pipeline completo**, zero epônimos removidos e p95 abaixo de 500 ms por nota na VPS. A medida em texto real é uma exigência a mais, proposta neste plano, e ainda precisa da sua confirmação.
- **Nenhum LLM no caminho da requisição.** O Qwen é só do laboratório.
- **Os pesos saem da imagem do app.** O roadmap pede o modelo empacotado na imagem do app e sugere ONNX dentro do processo Node. Com o serviço de inferência separado, os pesos ficam na imagem desse serviço, fixados por hash e sem download em execução. O roadmap recebe essa correção quando a frente B fechar o E1.
- **Falha fechada.** Se a proteção não completar, a saída é bloqueada. A edição e o salvamento da consulta nunca dependem do NER.
- **Privacidade dos registros**: [política de avaliação](avaliacao-ner-dados-e-benchmark.md). Só agregados e exemplos inventados em Git, chat e tickets.
- Histórico: [spike de nomes](ner-spike-nomes.md) e [redução de falsos positivos](handoff-reducao-falsos-positivos-ner.md).

## Decisões fechadas em 18/12

1. A rotina semanal copia o backup noturno de produção, só leitura. Autorizado.
2. O laboratório é um job do Hermes no `reporter` (e-mail e Telegram), duplicado no `filipelopes-bot` (WhatsApp, no número home).
3. O texto real é lido localmente pelo Qwen4. Nada além de contagens sai do Mac.
4. **Reserva para o conjunto de teste: mantida em 1 de cada 3 pacientes.** Hoje são 61 de 195. A lista fica numa página privada no Mac (`ner_lab.py holdout`).
5. **O tratamento não faz parte do nome.** Nome coberto é nome com todas as letras mascaradas; "dona" ou "Dr." de fora não é perda, e mascará-los junto não é erro. Por essa régua a dupla cobre **74 de 77** no gabarito v1 (72 na régua do spike, que exigia também o tratamento em 9 dos 77 trechos). O laboratório reporta as duas.

## O que a inspeção da VPS mostrou (18/12, só leitura)

**Infinity.** Não dá para colocar a dupla no que está instalado. Detalhes no [E1](ner-01-experimentos.md).

- Há dois serviços Infinity, e **nenhum expõe classificação por token**: os dois classificam o texto inteiro (um rótulo por texto), que não serve para achar o trecho de um nome.
- O NoHarm depende do seu próprio código de tokenização e janelas, que um servidor genérico não executa.

**Memória.** A VPS tem 48 GB de RAM, **41 GB em uso e 7,1 GB disponíveis. O swap está com 3,6 dos 4 GB usados**, sinal de que a máquina já trabalha apertada.

| Maiores consumidores (contêineres) | RAM |
| --- | ---: |
| MySQL do CIEL Lab (buffer pool de 6 GB, por ajuste) | 6,8 GB |
| Infinity antigo (7 modelos de embedding carregados) | 5,7 GB |
| Keycloak | 5,0 GB |
| Infinity 3 | 2,7 GB |
| Qdrant | 2,3 GB |
| API do CIEL Lab | 1,4 GB |
| Langfuse (web) | 1,1 GB |
| Os outros 86 contêineres | ~14 GB |

**O serviço de NER, medido no Mac** (os dois modelos num processo só): ~0,5 GB carregado, ~0,6 GB no pico, pronto em menos de 1 s. Na VPS (x86) o número muda um pouco; o limite proposto é 1 GB. Vale uma ordem de grandeza: os dois Infinity juntos ocupam 8,4 GB, mais de dez vezes o serviço.

## Auditoria dos 69 alarmes (18/12)

Você decidiu os 69 alarmes que ninguém tinha revisado: **69 de 69 não eram nome**. Pela sua leitura, a maioria é medicamento, planta ou epônimo ("saco de Douglas", "Waaler Rose").

- Os 96 alarmes da dupla no v1 agora estão **todos confirmados como mascaramento indevido**. A tabela de hipóteses deixa de ser provável: o que ela diz sobre alarmes removidos é fato.
- Nenhum nome escondido apareceu entre eles. O teto de recall do v1 não subiu por causa desses 69 (zero em 69 ainda admite até 5,3%, IC de 95%).
- A classe dominante de falso positivo é **vocabulário clínico**. O próximo experimento é um léxico de medicamentos, plantas e epônimos, sempre com o contraexemplo do profissional cujo sobrenome é um epônimo (ver [E4](ner-01-experimentos.md)).

## Decisões fechadas em 18/12 (continuação)

6. **O serviço de inferência é nosso, no `compose.yml` do próprio soap-ehr**, não no Infinity. Os modelos são específicos de saúde e não servem a outro projeto. Como o projeto é aberto, quem clonar o repositório sobe tudo com `docker compose up`: a imagem baixa os pesos na construção, com hash conferido, e não baixa nada em execução.
7. **Rede.** O serviço entra numa rede própria do compose, sem saída para a internet (`internal: true`), compartilhada só com o app. O banco continua na rede `data`, onde o Backup Runner o alcança. Nada disso toca a rede `internal` de 46 contêineres.
8. **Commit** de docs e skill autorizado.

## Decisões que dependem de você

1. **O serviço fica ligado o tempo todo, ou só roda em job?** Resposta completa e a recomendação estão no [P1](ner-02-execucao.md). Em resumo: enquanto plugins e MCP precisarem do NER na hora do pedido, ele tem de ficar ligado; só vira job quando a réplica `deid` existir e nada mais o chamar durante o dia.
2. **Alvo em texto real e tamanho do conjunto de teste**, antes de abrir o teste. Proposta: 98% contando só o nome, com intervalo de confiança declarado; se a margem não sustentar a decisão, ampliar a amostra em vez de liberar.
3. **Fonte do léxico de medicamentos, plantas e epônimos.** Proposta: partir dos vocabulários que o projeto já usa (CID-11 e CIEL para doenças e epônimos) e de uma lista pública de medicamentos; a fonte exata fica **a confirmar** antes do experimento.
