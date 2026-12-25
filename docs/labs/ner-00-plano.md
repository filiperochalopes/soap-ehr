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
| Sugestões escritas por LLM a partir de grupos de erro | Um catálogo fixo de 18 hipóteses, cada uma medida em dado revisado por humano (nomes perdidos e alarmes removidos) | Sugestão sem número não dá para decidir. E nenhum texto livre precisa sair do Mac |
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
| B. Serviço de inferência e app | [P1 a P3](ner-02-execucao.md): o serviço próprio no `compose.yml` do app, depois a camada única | Serviço de inferência com paridade provada; depois a camada única no app | **P1 construído em 18/12** na branch `feat/v0.4-ner-service` (ver abaixo); P2 e P3 a fazer |
| Laboratório | [Rotina semanal](ner-03-laboratorio.md) | Relatório semanal e fila de revisão | No ar; quem opera é o perfil `reporter` com a skill `soap-ehr-ner-lab` |
| Portão de liberação | [E6](ner-01-experimentos.md) e [P5](ner-02-execucao.md) | Critério do roadmap (sintético) atingido, mais o resultado em texto real reportado com o intervalo; a decisão de liberar é sua | Depois de A e B |

A e B podem começar em paralelo. Código de produto só depois de E1 dizer qual serviço de inferência existe e de A congelar a política. Cada frente entrega: base e revisão, versões e hashes, comandos reproduzíveis sem segredo, testes executados e omitidos, resultado agregado, bloqueios e próximo passo.

## O que continua valendo

- **O critério do roadmap** (`docs/roadmap.md`, "Critério de pronto" do NER) é recall de PESSOA de pelo menos 0,98 **no corpus sintético com o pipeline completo**, zero epônimos removidos e p95 abaixo de 500 ms por nota na VPS. **Esse critério é um portão de liberação, não um bloqueio em execução:** o que bloqueia uma saída em execução é só o serviço indisponível (falha fechada). Se os 98% não forem atingidos, a camada de NER simplesmente não é declarada pronta, e a produção continua como está hoje (regras e cadastro, sem NER). Em 18/12 **ainda não está atingido**: o melhor sintético registrado é 95,2% e, em texto real, a dupla cobre 74 de 77 nomes (96,1%; IC de 95%: 89% a 99%). **Em texto real o número é reportado com o seu intervalo e não é portão** (decisão de 18/12, ver abaixo).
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

## Decisões fechadas em 18/12 (parte 3)

9. **O serviço fica ligado o tempo todo por enquanto**, e vira job quando a réplica `deid` existir (o roteiro está no [P1](ner-02-execucao.md)). A réplica não é o próximo passo: depende do serviço (P1), da política (P2) e de decisões do roadmap.
10. **Vocabulário clínico:** seguir com contexto de epônimo e lista curta de medicamentos e plantas, sem importar CID-11 nem CIEL inteiros. As regras entram com comentários que explicam a evidência de cada uma ([E4](ner-01-experimentos.md)).
11. **Keycloak e o resto da VPS ficam como estão.**

## P1 construído (18/12, branch `feat/v0.4-ner-service`)

O serviço de inferência existe, roda local e **não foi implantado**. Está em `ner/` (README com o contrato, os testes e as medidas). Resumo:

- Imagem de 580 MB que baixa os pesos na construção e confere o sha256 de cada arquivo; sem internet em execução; usuário sem privilégio; somente leitura; 1 GB e 2 CPUs; sem porta publicada.
- **25 testes passam dentro da imagem, em arm64 e em x86_64** (a arquitetura da VPS, sob emulação), com os trechos idênticos aos do código de referência.
- Posições em UTF-16, para o app fatiar o texto direto. Um erro real foi achado e corrigido pelos testes antes do primeiro uso.
- O log não tem texto nenhum, nem nos erros.
- **Dois achados que mudam o P2 e o P5:** a latência de uma nota depende do número de **frases** (NoHarm roda um modelo por frase): 439 ms para 4 mil caracteres de texto corrido e 2,9 s para 4 mil caracteres de frases curtas, no Docker Desktop com 2 threads; e a **confiança do BERTimbau varia ~0,02** entre plataformas, então os limiares do árbitro precisam de margem e de nova medida na VPS.
- **Conferência nas 1.233 notas reais, dentro do contêiner (feita depois, com a sua autorização):** o NoHarm bateu em 1.233 de 1.233 textos e o BERTimbau em 1.202 (31 textos com trechos diferentes). As diferenças são todas de **baixa confiança**: 22 trechos que só o serviço marcou (confiança de 0,22 a 0,62, mediana 0,38), 10 que sumiram e 6 mudanças de fronteira. É o int8 decidindo diferente onde estava indeciso. **O recall não muda:** a dupla continua cobrindo 74 de 77 nomes. Os alarmes passam de 96 para 102 (5 novos, ainda sem revisão), as mesmas 7 hipóteses sem perda continuam sem perder nome, e a de confiança do BERTimbau abaixo de 0,70 passa a cortar 19 alarmes em vez de 11. Consequência: **o serviço do contêiner passa a ser a referência dos limiares**, não o Mac; o laboratório deve passar a chamar o serviço em vez de ter o seu próprio código dos modelos (item do P2).
- **Latência real por nota, no contêiner (Docker Desktop, 2 threads):** p50 64 ms, p95 315 ms, p99 588 ms, máximo 1.028 ms nas 1.233 notas. Nas 65 notas com mais de 1.000 caracteres, mediana de 308 ms. Pico de memória do processo: 415 MB. A VPS continua sem medida.

## Experimento do vocabulário (18/12)

Resultado em uma linha: **o vocabulário por contexto rendeu pouco; a forma do alarme rendeu muito.** Os detalhes e as tabelas estão no [E4](ner-01-experimentos.md).

- Epônimo, medicamento e planta por contexto: 2, 5 e 0 alarmes removidos, sem perder nome. Só 7 dos 96 alarmes vêm depois de um "de" ou de um verbo de prescrição.
- **Item de lista** (só um modelo marcou, depois de vírgula, "e"/"ou" ou dois-pontos): 19 alarmes removidos, 0 nomes perdidos.
- **As 10 regras que não perdem nome, juntas: de 96 para 43 alarmes, com os mesmos 74 nomes** (41 com as previsões do contêiner). A meta intermediária de 50 foi atingida no conjunto de desenvolvimento. É o mesmo conjunto em que as regras foram desenhadas: o teto de uma perda real é de ~5% (IC de 95%), e só o conjunto de teste separado confirma.
- Cada regra do catálogo tem, no código (`lab_core.py`), o porquê, o risco com um contraexemplo concreto e a evidência medida, e há 12 testes novos com os contraexemplos. Duas limitações conhecidas estão marcadas como Zulm (um verbo solto antes de uma pessoa, "manter Fulana informada", e "chá de Fulana"). **O catálogo está no laboratório, fora do repositório do app**; ele entra no app quando o P2 portar a política, levando os comentários junto.
- Nenhum léxico externo foi necessário até aqui, então **não há mais uma "fonte do léxico" a confirmar**.

## Pendências

Sem decisão de produto aberta. Pendências de execução, em ordem:

1. **Commit do P1** na branch `feat/v0.4-ner-service` (pasta `ner/`, compose e docs). Aguardando o seu aval.
2. **O laboratório passa a chamar o serviço** em vez de ter o seu próprio código dos modelos, para os limiares serem medidos no que vai para a produção (o contêiner mostrou ~2,5% dos textos com trechos de baixa confiança diferentes). Refazer a página de auditoria com as previsões do contêiner revisa os 5 alarmes novos.
3. **Medir na VPS**: latência por nota e confiança do BERTimbau na CPU de lá. Precisa da sua autorização para rodar um contêiner de teste na VPS.
4. **P2**: portar a política (regras e comentários) para `app/lib/privacy/`, com o cliente em TypeScript.
