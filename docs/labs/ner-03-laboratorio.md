# 03 · Laboratório semanal no Mac

[Plano e estado](ner-00-plano.md) · [Experimentos](ner-01-experimentos.md) · [Camada no app](ner-02-execucao.md). No ar desde 18/12/2026. Só métricas e categorias.

**Não é serviço de produção.** Serve para descobrir onde a camada de nomes erra e medir hipóteses para o árbitro. Não treina modelo, não muda regra e não escreve em produção. Se o Mac ficar desligado, o prontuário não percebe.

## Como roda

```text
Hermes (agendador)                     domingo 09:00 e 09:05
 ├─ perfil reporter         job sem agente ─┐
 └─ perfil filipelopes-bot  job sem agente ─┤  o primeiro roda; o outro espera e repete o resultado
                                            ▼
                         ner_lab.py (script, direto no Mac)
   1. ssh contabo-vps (só leitura): dump noturno mais novo, SHA-256 conferido
   2. restaura num banco descartável dentro do clone local; extrai; apaga banco e dump
   3. separa os textos novos (HMAC do conteúdo) e os pacientes reservados
   4. BERTimbau + NoHarm (ONNX, CPU)  ┐
   5. Qwen4 no oMLX, texto inteiro    ┘→ compara → fila privada de revisão
   6. mede o catálogo de hipóteses no gabarito v1 e no que você já revisou
   7. relatório só de contagens
                                            ▼
      e-mail (relatório completo) · Telegram · WhatsApp (resumo)
```

| Peça | Onde |
| --- | --- |
| Job `soap-ehr NER Lab: rodada semanal` | Perfil `reporter`, domingo 09:00. Envia o relatório por e-mail e o resumo no Telegram |
| Job `soap-ehr NER Lab: rodada semanal (WhatsApp)` | Perfil `filipelopes-bot`, domingo 09:05. Envia o resumo no número home do WhatsApp |
| Skill `soap-ehr-ner-lab` | `skills/soap-ehr-ner-lab/` neste repositório, ligada ao perfil `reporter` |
| Código da rodada | `~/Desktop/Development/fhir-soap-record-local/ner-lab/`, fora do repositório do app para o job não quebrar numa troca de branch |
| Dados privados | `~/.local/share/soap-ehr-prod-clone/work/lab/` (pasta `700`, arquivos `600`) |

Os dois jobs são **só script**: nenhum modelo de nuvem participa, nem para escrever a mensagem. O job do `filipelopes-bot` é uma cópia do primeiro: se o do `reporter` não rodar, ele faz a rodada sozinho, e o e-mail sai no disparo seguinte do `reporter`. Duas chamadas no mesmo dia nunca repetem o trabalho.

## Contrato de privacidade

| Regra | Como é garantida |
| --- | --- |
| Texto de prontuário não sai do Mac | O leitor só aceita endereço de loopback; apontar para fora faz a rodada falhar |
| Mensagens só com contagens | Tudo o que vai para e-mail, Telegram e WhatsApp passa por uma guarda de vocabulário fechado: número, data, hash ou rótulo conhecido. Qualquer outra palavra derruba o relatório |
| Falha não vaza | O agendador entrega `stdout` e `stderr` quando um script falha. O launcher descarta o `stderr` e só repassa a mensagem do próprio laboratório ("falhou na etapa X"). O detalhe fica num log privado |
| Produção só em leitura | Três comandos por SSH: listar a pasta de backups, ler SHA-256 e tamanho, copiar o arquivo. Nenhuma consulta ao banco de produção |
| Gabarito v1 intacto | O backup novo vai para um banco separado (`soap_lab`), apagado depois da extração. O banco e os arquivos do v1 não são tocados |
| Retenção mínima | O dump e o banco da rodada são apagados na hora. Só ficam os textos que entraram na fila de revisão (30 dias) e os que você revisou |
| Agente não lê a pasta privada | A skill do `reporter` proíbe abrir a pasta e dá só os comandos que imprimem contagens |

## O que cada rodada entrega

- **Resumo** (Telegram e WhatsApp): textos novos, analisados, reservados e pendentes; possíveis vazamentos, possíveis excessos, fronteiras diferentes; tamanho da fila; a hipótese mais promissora.
- **Relatório** (e-mail): o resumo, o perfil dos possíveis excessos (quem marcou, forma, seção), o efeito de cada hipótese nos textos da semana, a tabela de hipóteses medida no gabarito v1 e nos itens já revisados, a sugestão da semana e os limites.
- **Fila de revisão** (página privada no Mac): cada divergência com o texto inteiro da seção, em ordem embaralhada e **sem dizer quem marcou**, mais uma amostra de textos em que ninguém marcou nada. Você decide "é nome", "não é" ou "dúvida", exporta, e a rodada seguinte importa.

Vocabulário do relatório:

| Termo | Significado |
| --- | --- |
| Possível vazamento | Nome que o Qwen leu e a dupla não mascarou |
| Possível excesso | Trecho que a dupla mascarou e o Qwen não leu como nome |
| Fronteira diferente | Nome coberto só em parte pela dupla |
| Reservado | Texto novo de um paciente separado para o conjunto de teste; o laboratório não o lê |
| Pendente | Texto que o Qwen não conseguiu ler ou que passou do teto da rodada; volta na próxima |

O Qwen é um leitor, não a verdade. Uma divergência só vira rótulo depois da sua revisão.

## As hipóteses

O catálogo tem 13 hipóteses de característica para o árbitro (frequência entre pacientes, limiares de confiança por modelo, seção, exclusividade, forma, contexto de dose). Para cada uma o laboratório mede, em dado revisado por humano, quantos alarmes ela removeria e quantos nomes perderia. Nenhuma desfaz uma correspondência com o cadastro nem um trecho precedido de pista de nome. A primeira medida está em [E4](ner-01-experimentos.md).

Não há texto livre escrito por LLM no relatório. A frase de sugestão é montada a partir dos números.

Uma hipótese só chega à produção assim: você aprova → ticket → teste sintético com contraexemplo → mudança na política candidata → comparação pareada → conjunto de teste separado → revisão → versão.

## Verificado em 18/12/2026

| Verificação | Resultado |
| --- | --- |
| Testes do código, com texto inventado | 55 passam (lógica, fluxo da rodada com modelos falsos, launcher, auditoria do v1) |
| Autoteste com notas inventadas, modelos e Qwen reais, **dentro do agendador** | Passou: 8 de 8 textos, 9 nomes em que os dois lados concordam, 0 textos novos na segunda rodada |
| Rodada real pelo job do `reporter` | Backup de 18/12 copiado (967.445 bytes, SHA-256 conferido), restaurado, 1.233 textos extraídos, e-mail enviado; o Hermes registrou a entrega no Telegram sem erro |
| Job do `filipelopes-bot` no mesmo dia | Não repetiu a rodada; o Hermes registrou a entrega do mesmo resumo no WhatsApp sem erro |
| Controles no gabarito v1 | Reproduzidos: ver o [plano](ner-00-plano.md) |
| Limpeza | Banco `soap_lab` e dump apagados; clone com as mesmas 407 composições |

**A rodada real achou 0 textos novos, e isso está certo**: o backup de 18/12 tem as mesmas 407 composições do clone de 10/12, e a última é de 08/12. Por isso a parte "modelos e Qwen em notas novas de verdade" ainda não foi exercida com dado real novo. Ela foi exercida com notas inventadas no agendador e, com texto real, no controle do leitor sobre o v1 (73 de 77).

## Limites conhecidos

- **Os números das hipóteses são otimistas**: vêm do conjunto em que elas foram desenhadas.
- **O "cadastro" do laboratório é uma aproximação** em Python da camada 1 do app. Quando a política única existir no app, o laboratório deve usá-la.
- **Duas réguas no relatório.** A que vale conta só o nome (74 de 77 para a dupla). A do spike, que exigia também o tratamento, aparece como controle (72 de 77).
- **A fila mostra divergências**, não uma amostra natural. Serve para achar contraexemplos, não para estimar recall.
- **A importação das decisões procura o arquivo em Downloads**. Se o macOS negar essa pasta ao agendador, mova o arquivo para `inbox/` na pasta do laboratório.
- **Se o Mac estiver dormindo no domingo às 09:00**, o Hermes instalado só recupera o disparo se o Mac acordar em até 2 horas. Depois disso a rodada da semana é pulada. Nada se perde: a seguinte pega tudo o que for novo desde a última.
- **Volume baixo**: num prontuário de uma pessoa há semanas sem nota nova. O conjunto de teste reservado vai crescer devagar.

## Páginas privadas que você abre no Mac

Ficam na pasta de dados privados do laboratório. Abra no seu navegador; nenhum agente as abre.

| Página | Para quê | Como nasce |
| --- | --- | --- |
| `revisao-lab.html` | Decidir as divergências das rodadas semanais | Toda rodada a regenera |
| `auditoria-alarmes-v1.html` | Decidir os 69 alarmes do v1 que ninguém revisou (**feito em 18/12**: nenhum era nome). Exporta um JSON com identificador, decisão e anotação, sem texto | `ner_lab.py audit-v1` |
| `pacientes-reservados.html` | Ver quais pacientes estão reservados para o conjunto de teste (hoje 61 de 195) | `ner_lab.py holdout`, e toda rodada que copia um backup |

O JSON exportado cai em Downloads e a rodada seguinte o importa. Para ver o efeito sem esperar o domingo: `ner_lab.py evidence`.

## Operar

Peça ao `reporter` ("como foi a rodada do NER?", "rode agora", "pause o laboratório") ou use os comandos da skill. Para desligar só a cópia do backup: `refresh.enabled` em `config.json` na pasta do código. Para parar tudo: `hermes -p reporter cron pause <id>` e o mesmo no `filipelopes-bot`.
