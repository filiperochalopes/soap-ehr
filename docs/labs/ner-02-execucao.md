# 02 · Execução da camada de privacidade em produção

[Plano e estado](ner-00-plano.md) · [Experimentos](ner-01-experimentos.md). É um plano em fatias de PR: nada aqui existe ainda no app.

Começa quando a frente de experimentos congelar a política. O serviço de inferência já está decidido (o E1 mostrou que o Infinity instalado não serve): é um serviço próprio, no `compose.yml` do soap-ehr. Não depende do laboratório semanal.

## As cinco camadas e onde cada uma roda

| Camada | Onde | O que faz |
| --- | --- | --- |
| 1. Regras e cadastro | App (`app/lib/privacy/`) | Identificadores com formato (CPF, CNS, telefone, e-mail) e nomes do paciente e dos contatos. É o que `scrubClinicalText` já faz, com o cadastro ampliado do E3 |
| 2. Detecção | Serviço de inferência separado, por API | BERTimbau e NoHarm devolvem trechos de pessoa, com confiança, para cada texto |
| 3. Árbitro | App | Decide quais trechos mascarar a partir de origem, confiança, seção, pistas e cadastro. É a política congelada no E4 |
| 4. Exceções clínicas | App | Siglas, medicamentos, exames e epônimos, sempre lidos no contexto |
| 5. Substituição | App | Troca os trechos por marcadores, sem quebrar a reidratação que já existe |

O árbitro fica no app porque só o app conhece o cadastro e a seção. O serviço de inferência não conhece banco, paciente nem destino do texto: recebe texto e devolve posições.

Três resultados possíveis, e só três: trecho duvidoso é mascarado; exceção validada e sem conflito é preservada; execução incompleta bloqueia a saída inteira. A etapa de exceções nunca desfaz uma proteção da camada 1.

## P1 · Serviço de inferência e contrato

**Passo 2 construído em 18/12** (branch `feat/v0.4-ner-service`, pasta `ner/`, sem implantação). Os passos 1, 3 e 4 seguem a fazer; o cliente em TypeScript (passos 3 e 4) usa o contrato do `ner/README.md`.

1. **Travar o comportamento de hoje.** Antes de mexer, fixar com testes a saída atual de `app/lib/privacy/scrub.ts` (os testes em `privacy.test.ts` e `rehydrate.test.ts` são o ponto de partida). Testes de paridade ficam separados dos testes das melhorias.
2. **Criar o serviço de inferência no `compose.yml` do app** (decidido em 18/12). Os modelos são específicos de saúde e não servem a outro projeto; o projeto é aberto, então quem clonar o repositório sobe tudo com `docker compose up`.
   - **Código.** Uma pasta `ner/` no repositório, com o `Dockerfile` e a classe de referência do laboratório (a que reproduziu 1.233 de 1.233 textos). Python, porque o NoHarm é runtime Python. O laboratório semanal passa a importar o mesmo código.
   - **Pesos.** Baixados na construção da imagem, com o hash conferido (o pacote do NoHarm vem do site do projeto, com `.md5`; o BERTimbau, do Hugging Face), e fixados por versão. Nada de download em execução. Os pesos não entram no git; também não somos nós que os redistribuímos, e as licenças (MIT) continuam com os autores.
   - **Rede.** Uma rede do próprio compose, com `internal: true` (sem saída para a internet), à qual só o app e o serviço pertencem. O serviço não entra na rede `data`: não conhece o banco. O banco e o Backup Runner continuam como estão, na rede `data`.
   - **Recursos.** Limite de 1 GB de RAM e 2 CPUs (medido no Mac: ~0,6 GB no pico). Sem porta publicada no host. Verificação de saúde que só responde depois de carregar os dois modelos. Nenhum registro do corpo das requisições. Limite de tamanho de corpo e de fila.
   - **Quando usar o que.** O serviço sobe com o app por padrão. Veja "Ligado sempre ou em job" abaixo.
3. **Escrever o cliente só no servidor**, em `app/lib/privacy/`. Entrada por lote: texto e a lista fixa de modelos. Saída por texto e por modelo: lista de intervalos de pessoa, com confiança quando o serviço a fornece. Endereço e modelos vêm da configuração do servidor, nunca de entrada do usuário. O cliente não envia cadastro, identificadores do paciente nem cookies.
4. **Normalizar as posições** para índices do texto original em UTF-16, que é o que o JavaScript usa. Cobrir quebras de linha (o NoHarm desloca posições) e janelas de texto longo. Resposta com item faltando, modelo errado ou posição fora do texto é erro, não lista vazia.

**Risco de desempenho a medir antes de fechar:** no Mac, uma nota de 4 mil caracteres levou ~410 ms com os dois modelos em série (mediana de 30 ms em textos reais, p95 de 112 ms). O critério do roadmap é p95 abaixo de 500 ms por nota na VPS, que é x86 e compartilhada. Pode estourar; as saídas são rodar os dois modelos em paralelo dentro do serviço ou limitar as threads. Isso só se decide medindo na VPS.

Aceite: testes com transporte falso e um teste real, com notas inventadas, contra a imagem do serviço. Lote fora de ordem, resposta malformada, falta de autenticação, tempo esgotado e truncamento nunca resultam em texto liberado.

### Ligado sempre ou em job

Medido no Mac: o serviço fica pronto em menos de 1 s depois que o processo inicia (carregar os dois modelos leva 0,6 s). Subir e derrubar é barato, então os dois modos são viáveis. A escolha é de quem chama o NER:

| Quem chama | Quando | Precisa do serviço no ar? |
| --- | --- | --- |
| Plugins e MCP, hoje | Na hora do pedido, durante o dia | **Sim.** Sem o serviço, a saída é bloqueada (falha fechada) |
| Preparação de consulta | Na véspera, em lote | Só durante o lote |
| Réplica `deid` (roadmap, D4.6) | Job noturno depois do backup | Só durante o job. Quando ela existir, o MCP lê dela e sai do caminho do pedido |

- **Agora:** ligado sempre, 0,6 GB de pico. É a única forma de plugins e MCP funcionarem sem bloqueio.
- **Depois da réplica:** se o MCP passar a ler da réplica e nada mais chamar o NER durante o dia, o serviço vira job: o script noturno faz `docker compose up -d ner`, roda a carga, depois `docker compose stop ner`. A imagem fica no disco e nada é baixado de novo. Os plugins que enviam a nota em edição a um modelo externo continuam precisando dele na hora; se esses plugins permanecerem, o serviço fica ligado.
- **Não existe "subir só quando o pedido chega":** o app não pode ter o socket do Docker (daria controle da VPS inteira a quem invadisse o app).

## P2 · Política única

Uma função só, usada por todos os consumidores, com a política, o léxico e a versão dos modelos formando uma unidade versionada.

| Camada | Prova mínima |
| --- | --- |
| 1. Regras e cadastro | CPF, CNS, telefone, e-mail, nome com e sem acento, sobrenome que é palavra comum, nome composto, inicial com sobrenome. Nenhuma máscara de hoje se perde |
| 2. Detecção | Nome na borda de janela e no fim de nota longa; profissional e acompanhante fora do Subjetivo |
| 3. Árbitro | Tabela de decisão para concordância, trecho de um modelo só, confiança ausente e sinais em conflito. Nenhuma seção é excluída inteira |
| 4. Exceções | Pares: epônimo clínico e profissional com o mesmo sobrenome; medicamento e pessoa; laudo em caixa alta |
| 5. Substituição | Nome repetido, nomes vizinhos, trechos sobrepostos, Unicode fora do plano básico, e a reidratação continua funcionando |

O laboratório deve passar a usar esta mesma política quando ela existir, em vez de manter uma cópia das regras em Python.

## P3 · Consumidores e falhas

Quem chama `scrubClinicalText` hoje e passa a chamar a camada nova, que é assíncrona:

- **MCP**: `app/lib/mcp/tools/listar-registros.ts` (`listRecords`, até 20 registros por página). Um lote por página, cobrindo títulos, seções e narrativa. Página inteira ou erro: nunca resultado parcial.
- **Plugins**: `app/lib/soap-plugins/anonymize.ts` e a rota `app/routes/app.patients.$patientId.soap-plugins.calc-mcp.ts`. Se a proteção falhar, o provedor não recebe nada e a tela mostra um aviso recuperável, sem perder o rascunho (regra do `AGENTS.md`).
- **Script** `scripts/get-anonymized-soap-records.mjs`: mesmo caminho, e nenhum arquivo parcial em caso de falha.

- **Preparação de consulta** (só na branch `feat/consultation-prep`, ainda sem merge): `app/lib/consultation-prep.server.ts` e `app/lib/clinical-summary.server.ts` também chamam a função. Entram na migração quando a branch for integrada.

Antes de fechar, procurar de novo por consumidores (`git grep scrubClinicalText`).

Falhas a simular: conexão recusada, fila cheia, erro de um dos modelos, texto longo demais, cancelamento e falha no último item do lote. Em todas: erro genérico, nenhum texto original na resposta, nos logs ou no rastreamento, e nenhuma queda para "só regex".

## P5 · Liberação e reversão

(Não há P4: cache e pré-processamento saíram da primeira entrega. Se a latência medida pedir reuso, ele vem com a réplica `deid`, que já prevê tirar o NER do caminho da requisição.)

- Suítes novas no executor do projeto. `pnpm run test`, `pnpm run typecheck` e `pnpm run build` passando, mais o teste real sintético contra o serviço. Nenhum dado real em CI.
- Portão: recall no sintético com o pipeline completo de pelo menos 98% (hoje o melhor registrado é 95,2%), zero epônimos da suíte mascarados e p95 abaixo de 500 ms por nota na VPS. O resultado em texto real (E6) vai junto, com o intervalo, para a sua decisão; não é limite automático. Reprovar o portão não bloqueia nada em execução: só mantém o NER fora da produção.
- Ativação com a versão anterior disponível e a reversão ensaiada. Acompanhar só contagens: tempo, erros, bloqueios e versão. Taxa de máscaras não mede recall.
- Suspeita de vazamento, incompatibilidade ou lentidão persistente: suspender as saídas afetadas e reverter o conjunto (política, léxico e modelos juntos).
