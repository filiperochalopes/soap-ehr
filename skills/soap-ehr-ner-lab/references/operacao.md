# Operação do laboratório de NER

Referência da skill `soap-ehr-ner-lab`. Nenhum dado clínico aqui.

## Onde fica cada coisa

| O que | Onde | Pode ser lido por agente? |
| --- | --- | --- |
| Código do laboratório (`ner_lab.py`, `lab_core.py`, `hermes_entry.py`, testes, `config.json`, modelo da página de revisão) | `~/Desktop/Development/fhir-soap-record-local/ner-lab/` | Sim |
| Ambiente Python e modelos ONNX | `~/Desktop/Development/fhir-soap-record-local/ner-spike/` (`.venv`, `models/`, `noharm-pkg/`) | Sim (não há texto clínico) |
| Stubs do agendador | `~/.hermes/profiles/reporter/scripts/soap-ehr-ner-lab.py` e `~/.hermes/profiles/filipelopes-bot/scripts/soap-ehr-ner-lab.py` | Sim |
| Dados privados do laboratório | `~/.local/share/soap-ehr-prod-clone/work/lab/` (pasta `700`, arquivos `600`) | **Não** |
| Gabarito humano v1 e caches do spike | `~/.local/share/soap-ehr-prod-clone/work/` | **Não** |

O código fica fora do repositório do app de propósito: o job não pode quebrar quando alguém troca de branch.

Dentro da pasta privada (só para saber o que existe, não para abrir): `state.json` (último backup processado), `seen.txt` e `holdout.txt` (identificadores HMAC dos textos já vistos e dos reservados), `queue.jsonl` (fila de revisão, com texto), `revisao-lab.html` (página de revisão), `dev.jsonl` (itens já revisados), `inbox/` (decisões exportadas), `rounds/<data>/` (`round.json`, `report.txt`, `report.html`, só contagens), `logs/`, `v1_scores.json` (confianças dos modelos nos textos do v1), `auditoria-alarmes-v1.html` (auditoria dos alarmes do v1, com texto), `auditoria-v1-rows.json` e `auditoria-v1.json` (mapa dos trechos e decisões importadas), `pacientes-reservados.html` (lista dos reservados, com nomes).

## O que a rodada faz, em ordem

| Etapa (nome na mensagem de falha) | O que faz |
| --- | --- |
| preparo | Trava de execução única, importa decisões exportadas, expira itens da fila com mais de 30 dias |
| cópia do backup | `ssh contabo-vps` lista `/var/www/backups/runner/latest/`, lê SHA-256 e tamanho, copia o dump mais novo com `scp` e confere os dois |
| restauração local | Cria o banco `soap_lab` no contêiner `soapehr-prod-clone` e restaura o dump nele. O banco `soap_ehr` do gabarito v1 não é tocado |
| extração dos textos | Lê a última versão completa de cada composição, por seção. Depois apaga o banco `soap_lab` e o dump |
| seleção dos textos novos | Texto novo = HMAC de (paciente, seção, texto) ainda não visto. Separa os pacientes reservados e aplica o teto por rodada |
| detecção pelos modelos | BERTimbau-large e NoHarm em CPU, com confiança por trecho; filtro de siglas |
| leitura pelo Qwen | Inicia o oMLX se preciso; o modelo lê o texto inteiro de cada seção; só entra trecho que existe literalmente no texto |
| comparação | Classifica cada trecho: concordam, possível vazamento, fronteira diferente, possível excesso. Alimenta a fila |
| evidência das hipóteses | Mede o catálogo de hipóteses no gabarito v1 e nos itens já revisados no laboratório |
| relatório | Monta o agregado, recusa qualquer valor fora do vocabulário fechado, grava relatório e página de revisão |
| envio do e-mail | Só no canal `reporter`, uma vez por rodada, pelo `himalaya` |

Um texto só conta como visto depois que o relatório passa. Se o Qwen falhar num texto, ele fica pendente para a rodada seguinte.

## Falhas: o que conferir

Confira só com comandos que não leem a pasta privada.

| Etapa | Causa provável | Conferir | O que dizer ao usuário |
| --- | --- | --- | --- |
| preparo | Outra rodada em andamento ou pasta sem permissão | `pgrep -fl ner_lab.py` | Esperar terminar; se não houver processo, rodar de novo |
| cópia do backup | VPS fora do ar, chave SSH, backup noturno não gerado | `ssh -o BatchMode=yes contabo-vps true; echo $?` | Sem cópia não há rodada; a próxima tenta de novo |
| restauração local | Docker parado ou contêiner do clone parado | `docker ps --format '{{.Names}} {{.Status}}'` | Subir o Docker Desktop ou o contêiner; não recriar o clone sem autorização |
| extração dos textos | Esquema mudou (migration nova) | Ver se houve release do soap-ehr com migration | O extrator precisa acompanhar o esquema: abrir ticket |
| detecção pelos modelos | Ambiente Python ou modelos removidos | `ls` do `.venv/bin/python` e de `models/` em `ner-spike` | Restaurar o ambiente do spike |
| leitura pelo Qwen | Keychain bloqueado, oMLX não inicia | `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8000/health` | Abrir o oMLX; sem leitor os textos ficam pendentes, sem perda |
| relatório | Um valor fora do vocabulário tentou entrar (guarda anti-vazamento) | Nada a conferir | Bug no laboratório: avisar e não reenviar nada |
| envio do e-mail | Conta do `himalaya` | `himalaya account list` | O relatório fica salvo; o próximo disparo do `reporter` reenvia |

"Qwen indisponível" na mensagem não é falha: a rodada terminou e os textos esperam a próxima.

## Ajustes em `config.json`

| Chave | Padrão | Efeito |
| --- | --- | --- |
| `refresh.enabled` | `true` | `false` desliga a cópia do backup (a rodada lê o clone local) |
| `holdout.patient_mod` | `3` | 1 em cada N pacientes é reservado para o conjunto de teste; `0` desliga. Mudar depois de começar mistura os conjuntos |
| `limits.max_texts_per_round` | `400` | Teto de textos lidos pelo Qwen por rodada; o resto fica pendente |
| `limits.sample_unmarked` | `10` | Textos sem marcação sorteados por rodada para a fila |
| `limits.queue_ttl_days` | `30` | Item não revisado sai da fila depois disso |
| `llm.model` | `Qwen4-35B-A3B-oQ4e-mtp` | Trocar exige `reader-check` antes |
| `email.*` | conta, remetente e destinatário | Mesmos do Radar semanal |

O leitor só aceita endereço de loopback: apontar para um serviço remoto faz a rodada falhar de propósito.

## Como uma hipótese chega à produção

Relatório → você aprova uma hipótese → ticket → exemplo sintético e teste de regressão com contraexemplo → mudança na política candidata, em branch → comparação pareada no conjunto de desenvolvimento → validação no conjunto de teste separado → revisão → versão. O laboratório nunca pula etapas nem aplica nada sozinho.
