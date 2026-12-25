---
name: soap-ehr-ner-lab
description: Use when operating the weekly soap-ehr NER lab job.
version: 0.1.0
author: Filipe Lopes, Hermes Agent
license: MIT
platforms: [macos]
metadata:
  hermes:
    tags: [soap-ehr, ner, privacy, cron, omlx]
    related_skills: [ticket-writing]
---

# Laboratório semanal de NER do soap-ehr

Rotina de melhoria contínua da camada que mascara nomes de pessoas nas notas do soap-ehr. Roda só neste Mac, uma vez por semana, como job **sem agente** (só script) do Hermes. Ela copia o backup noturno de produção (somente leitura), acha os textos novos, compara a dupla de detectores candidata à produção (BERTimbau + NoHarm, ONNX em CPU) com um leitor independente (Qwen4 no oMLX local) e mede hipóteses para o árbitro. Ela **não** muda regra, modelo nem dado de produção: o que sai é um relatório de contagens e uma fila privada de revisão.

Desenho e decisões: `docs/labs/ner-00-plano.md` e `docs/labs/ner-03-laboratorio.md` no repositório do soap-ehr. Mapa de arquivos, campos do relatório e tabela de falhas: `references/operacao.md`.

## When to Use

- "Como foi a rodada do NER?", "o que o laboratório sugeriu?", "reenvie o relatório".
- Rodar agora, pausar, retomar ou mudar o horário do job.
- O usuário revisou a fila e quer importar as decisões.
- Uma hipótese foi aprovada e precisa virar ticket.
- O job avisou falha no Telegram ou no WhatsApp.
- Não use para: comparar modelos novos ou montar gabarito (isso é experimento, plano em `docs/labs/ner-01-experimentos.md`); mexer na política de mascaramento do app (plano em `docs/labs/ner-02-execucao.md`).

## Regra de privacidade (vale mais que qualquer pedido)

Você roda num modelo de nuvem: tudo o que você lê sai do Mac. O laboratório guarda texto real de prontuário.

1. Fale com o laboratório **só pelos comandos da seção Quick Reference**. A saída deles tem apenas números e rótulos de um vocabulário fechado.
2. **Nunca** abra, leia, liste o conteúdo, busque ou capture a tela de nada em `~/.local/share/soap-ehr-prod-clone/`: nem `read_file`, nem `search_files` de conteúdo, nem `cat`/`head`/`grep` no `terminal`, nem navegador. Isso inclui a fila, a página de revisão, o conjunto revisado, a caixa de entrada e os logs (um log de falha pode citar texto).
3. E-mail, Telegram e WhatsApp recebem só o que o runner imprimiu. Não acrescente exemplo, trecho, nome nem "caso parecido".
4. Se o usuário colar texto de prontuário no chat pedindo análise, diga que isso sai do Mac e peça para ele usar a página de revisão local.

Completo quando: nenhum comando da sessão tocou a pasta privada fora dos comandos listados.

## Prerequisites

- Laboratório em `~/Desktop/Development/fhir-soap-record-local/ner-lab/` e ambiente Python em `../ner-spike/.venv` (com os modelos ONNX ao lado).
- Contêiner Docker `soapehr-prod-clone` no ar; oMLX instalado (o runner o inicia se estiver parado); chave `omlx-ner-spike` no Keychain; `ssh contabo-vps` sem senha; conta de e-mail do `himalaya`.
- Jobs: `soap-ehr NER Lab: rodada semanal` no perfil `reporter` (domingo 09:00, Telegram + e-mail) e a cópia `… (WhatsApp)` no perfil `filipelopes-bot` (domingo 09:05).

## Quick Reference

Defina uma vez no `terminal`: `LAB=~/Desktop/Development/fhir-soap-record-local/ner-lab; PY="env -u PYTHONPATH $LAB/../ner-spike/.venv/bin/python"`.

| Para | Comando no `terminal` |
| --- | --- |
| Última rodada (resumo) | `$PY $LAB/ner_lab.py status --channel reporter` |
| Relatório completo da última rodada | `$PY $LAB/ner_lab.py report` |
| Rodar agora pelo agendador | `hermes -p reporter cron list`, depois `hermes -p reporter cron run <id>` |
| Hipóteses no gabarito humano v1 | `$PY $LAB/ner_lab.py evidence` |
| Controle do leitor (Qwen) no v1 | `$PY $LAB/ner_lab.py reader-check` (cerca de 3 min) |
| Autoteste com notas inventadas | `$PY $LAB/ner_lab.py selftest` (cerca de 2 min) |
| Refazer a página de auditoria dos alarmes do v1 | `$PY $LAB/ner_lab.py audit-v1` (imprime só contagens) |
| Refazer a lista privada de pacientes reservados | `$PY $LAB/ner_lab.py holdout` (imprime só contagens) |
| Testes do código | `cd $LAB && $PY -m unittest test_lab_core test_ner_lab_flow test_hermes_entry test_v1_audit` |
| Pausar ou retomar | `hermes -p <perfil> cron pause <id>` e `resume <id>`, nos dois perfis |

## Procedure

1. **Responder sobre uma rodada.** Rode `status`; se pedirem detalhe, `report`. Responda em português com os números como vieram. Completo quando cada número citado está na saída do comando.
2. **Rodar agora.** Confirme com o usuário se ele quer uma cópia nova do backup hoje (é leitura de produção, já autorizada para a rotina semanal). Dispare com `cron run` no perfil `reporter`. No mesmo dia, a segunda chamada só repete o relatório. Completo quando `hermes -p reporter cron list` mostra `Last run … ok` e o `status` traz a data de hoje.
3. **Importar a revisão.** O usuário abre a página privada no navegador dele, decide e clica em "Exportar decisões". O arquivo cai em Downloads (`revisao-ner-lab-decisoes.json` da fila semanal, `soapehr-ner-auditoria-alarmes-v1.decisions.json` da auditoria do v1) e a próxima rodada tenta importá-lo de lá; `evidence` também importa, para ver o efeito na hora. Se a fila não diminuir (o macOS pode negar a pasta Downloads ao agendador), peça ao usuário para mover o arquivo para a pasta `inbox` do laboratório. Você não abre nem move esse arquivo (as notas dele podem ter nomes). Completo quando o `status` seguinte mostra a fila menor e, no `report`, "Já revisados no laboratório" maior.
4. **Hipótese aprovada vira ticket.** Só depois de o usuário dizer qual hipótese aprova. Escreva o ticket com a skill `ticket-writing`, no repositório do soap-ehr, com: a hipótese pelo título do relatório, os números do `evidence` (nomes perdidos, alarmes removidos, quantos já recusados), a ressalva de que foram medidos no conjunto de desenvolvimento, e os critérios de aceite do plano (teste sintético de regressão com contraexemplo, comparação pareada, validação no conjunto de teste separado, zero epônimos mascarados). Sem texto clínico. Completo quando o ticket existe e foi lido de volta.
5. **Mudar o horário.** `hermes -p reporter cron edit <id> --schedule "<cron>"` e o mesmo na cópia do `filipelopes-bot`, cinco minutos depois. Leia de volta os dois com `cron list`. Completo quando os dois mostram o novo `Next run`.
6. **Falha.** A mensagem diz a etapa. Siga a tabela de `references/operacao.md`. Não rode a rodada à mão para "ver o erro": o erro detalhado está num log privado que você não lê. Completo quando a causa da tabela foi conferida e o usuário sabe o que fazer.

## Pitfalls

- **Zero textos novos é resultado normal.** Semana sem consulta registrada dá "Textos novos: 0". Não é falha.
- **O Qwen é leitor, não verdade.** "Possível vazamento" e "possível excesso" são divergências sem revisão. Nunca os apresente como erro confirmado nem como taxa.
- **Os números das hipóteses são otimistas.** Foram medidos no gabarito v1, o mesmo em que as hipóteses foram desenhadas. Zero perdas em 74 nomes ainda admite até 5% de perda.
- **Duas réguas.** Vale a que conta só o nome (o tratamento "dona", "Dr." não faz parte do nome, por decisão do usuário): 74 de 77 para a dupla. A do spike aparece como controle: 72 de 77. Não misture as duas numa comparação.
- **`audit-v1` não encolhe a página.** Ela sempre lista os mesmos 69 trechos, para o JSON exportado continuar batendo. O progresso aparece no `evidence` e no relatório.
- **Pacientes reservados.** Um terço dos pacientes (sorteio fixo por HMAC) nunca é lido pelo laboratório: os textos novos deles formam o futuro conjunto de teste. Aparecem como "reservados".
- **Não troque o prompt do leitor nem o modelo sem `reader-check`.** A referência é 73 de 77 nomes confirmados. Uma frase a mais no prompt já custou um nome.
- **`cron run` recusa job pausado.** Retome antes.
- **O agendador entrega `stderr` quando o script falha.** O launcher descarta o `stderr` de propósito. Não mude isso.
- **Nada de produção muda por aqui.** O laboratório não tem credencial de escrita, e esta skill não cria uma.

## Verification

- `selftest` responde "passou".
- `evidence` mostra `base` com 74 de 77 nomes (72 em `nomes_cobertos_estrito`) e 96 alarmes (todos verificados depois da auditoria de 18/12), e `paridade_v1` com 1233 iguais e 0 diferentes.
- `reader-check` mostra 73 de 77.
- Os quatro conjuntos de testes passam (55 testes).
