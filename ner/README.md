# Serviço de NER de nomes (`ner/`)

Detecta nomes de pessoas em texto clínico com dois modelos que rodam em CPU: **BERTimbau-large NER** (HAREM, int8) e **NoHarm anony** (ONNX). Devolve, para cada texto, onde cada modelo vê um nome. Ele não sabe de pacientes nem de prontuários e não decide o que mascarar: quem decide é o app (camadas 1, 3, 4 e 5 em [docs/labs/ner-02-execucao.md](../docs/labs/ner-02-execucao.md)).

## Subir

```bash
docker compose up -d soap-ehr-ner      # constrói a imagem (baixa e confere os pesos) e sobe
docker compose logs soap-ehr-ner       # "models loaded in 0.4s revision=..."
```

A construção baixa ~180 MB e **confere o sha256 de cada arquivo** contra `models.lock.json`. O contêiner não baixa nada em execução e não tem rota para a internet (rede `ner`, `internal: true`). Não publica porta: só o app, na mesma rede, o alcança. Limites: 1 GB de RAM e 2 CPUs.

## Contrato (`POST /v1/detect`)

```json
{"items": [{"id": "a", "text": "Veio com a filha Zoelma Idenor."}]}
```

```json
{"version": 1, "revision": "ef09d4a1c6d32337", "items": [{"id": "a", "models": {
  "bertimbau": [{"start": 20, "end": 33, "score": 0.97}],
  "noharm":    [{"start": 20, "end": 33, "score": 0.91}]}}]}
```

- Posições em **UTF-16, fim exclusivo**: `texto.slice(start, end)` em JavaScript. Um emoji antes do nome já está contado.
- Os dois modelos estão **sempre** na resposta. Lista vazia quer dizer "este modelo não viu nome"; chave ausente é falha, e o cliente deve bloquear a saída.
- Limites: 32 itens, 20 mil caracteres por texto, 100 mil no total, 1 MB de corpo.
- Erros: `{"error": "<código fixo>"}` (`invalid_request`, `invalid_id`, `too_many_items`, `text_too_long`, `total_too_long`, `invalid_text`, `invalid_json`, `body_too_large`, `busy`, `internal`). O texto nunca volta num erro nem entra no log.
- `GET /health` (200 só depois de carregar os dois modelos) e `GET /v1/info` (versões, `revision` e limites).
- Uma fila curta: com 4 pedidos esperando, o seguinte recebe `503 busy`. O cliente trata como falha e bloqueia.

## Testes

```bash
docker build --target test ./ner     # roda tudo, inclusive a paridade com os modelos reais (~30 s)
```

Sem os modelos no disco (um checkout puro), `python -m unittest discover -s tests -t .` roda 21 testes e pula os 4 de paridade, avisando por quê. O arquivo `tests/golden_synthetic.json` guarda o que o código de referência do laboratório respondeu para textos inventados (emoji antes do nome, CRLF, letras decompostas, nota longa na fronteira de janela, maiúsculas, termos clínicos que não são nome). Os **trechos** têm de ser idênticos; a confiança aceita 0,03 de diferença.

## O que foi medido (18/12/2026)

| Verificação | Resultado |
| --- | --- |
| Testes na imagem, arm64 | 25 passam |
| Testes na imagem, x86_64 (arquitetura da VPS) sob emulação | 25 passam, trechos idênticos |
| Memória do contêiner depois de uma carga de chamadas | ~340 MB (limite 1 GB) |
| Previsões das 1.233 notas reais contra o cache do spike (contêiner arm64) | NoHarm: 1.233 de 1.233 iguais. BERTimbau: 1.202 iguais; 31 textos diferem, todos em trechos de confiança de 0,22 a 0,62 |
| Efeito dessas diferenças no gabarito humano v1 | Recall igual (74 de 77 nomes); alarmes de 96 para 102 |
| Latência real por nota no contêiner (2 threads) | p50 64 ms, p95 315 ms, p99 588 ms, máximo 1.028 ms |
| Carga dos modelos | 0,4 s; saudável em ~8 s a partir do `docker run` |
| Internet a partir da rede `ner` | sem rota |
| Log depois de chamadas com texto inventado | só contagens e tempos; nenhuma palavra do texto |

**Latência (Docker Desktop no Mac, 2 threads).** A de uma nota depende do número de **frases**, não só dos caracteres: o NoHarm roda um modelo por frase (~12 ms cada).

| Nota de ~4 mil caracteres | BERTimbau | NoHarm | Total |
| --- | ---: | ---: | ---: |
| 1 frase longa (texto corrido) | 291 ms | 148 ms | **439 ms** |
| 196 frases curtas (muitos "PA 120x80 mmHg.") | 423 ms | 2.522 ms | **2.945 ms** |

O critério do roadmap é p95 abaixo de 500 ms por nota **na VPS**, e a VPS não foi medida. Com 2 threads o contêiner rende mais do que com 4 (o limite de 2 CPUs estrangula). Se a medição na VPS estourar, as saídas são agrupar as frases do NoHarm em lote (muda o código de referência, então exige nova prova de paridade) ou limitar o tamanho do que vai ao serviço.

**A confiança varia entre plataformas.** Os trechos são idênticos, mas a confiança do BERTimbau int8 mudou ~0,02 (0,74 contra 0,758) entre o Mac e o Linux. Os limiares de confiança do árbitro precisam de margem de pelo menos isso e de nova medida na CPU da VPS.

## Trocar um modelo

1. Mude `url` e `sha256` em `models.lock.json`, num commit revisado.
2. Regere `tests/golden_synthetic.json` com o código de referência do laboratório e leia a diferença.
3. `docker build --target test ./ner` tem de passar. A `revision` da resposta muda sozinha.

## Licenças

BERTimbau NER (`rchuluc/bertimbau-large-ner-total-onnx`): MIT. NoHarm anony (`noharm-ai/noharm-anony`): MIT. NLTK e os dados do `punkt`: Apache-2.0. Os pesos não entram no repositório: cada pessoa os baixa na construção.
