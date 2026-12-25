# syntax=docker/dockerfile:1
#
# NER service. Three stages:
#   base     dependencies + pinned model files (downloaded and hash-checked here, never at runtime)
#   test     `docker build --target test ./ner` runs the whole suite, parity test included
#   runtime  the default: what compose runs, as a non-root user
FROM python:3.11-slim AS base
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    NER_MODELS_DIR=/opt/ner \
    NLTK_DATA=/opt/ner/nltk_data \
    NER_LOCK=/srv/ner/models.lock.json \
    NER_THREADS=2
WORKDIR /srv/ner

COPY requirements.txt ./
RUN pip install -r requirements.txt

COPY models.lock.json fetch_models.py ./
RUN python fetch_models.py --lock models.lock.json --dest /opt/ner

COPY ner_service ./ner_service

FROM base AS test
COPY tests ./tests
RUN python -m unittest discover -s tests -t . -v

FROM base AS runtime
RUN useradd --system --uid 10001 --no-create-home ner
USER ner
ENV NER_PORT=8080
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8080/health', timeout=3)"]
CMD ["python", "-m", "ner_service.server"]
