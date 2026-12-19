"""HTTP server (standard library only). Reachable only on the compose network `ner`; no authentication.

GET  /health     200 once both models are loaded
GET  /v1/info    versions, model revision, limits (no text)
POST /v1/detect  see api.py

Inference is serialized behind one lock (two CPUs, a handful of requests a day) and the queue is bounded:
beyond it the answer is 503 `busy`, so the caller blocks its output instead of waiting without end.
Nothing the client sends is ever logged: the access line carries counts and timing only.
"""
from __future__ import annotations

import hashlib
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import cast

from . import CONTRACT_VERSION, SERVICE_VERSION
from .api import ApiError, Limits, detect

MAX_WAITING = int(os.environ.get("NER_MAX_WAITING", "4"))


def revision_of(lock_path: Path) -> str:
    """Fingerprint of the service version plus the pinned model files. Changes whenever a weight changes."""
    digest = hashlib.sha256(SERVICE_VERSION.encode())
    digest.update(lock_path.read_bytes() if lock_path.exists() else b"no-lock")
    return digest.hexdigest()[:16]


class NerServer(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, address, detectors, revision: str, limits: Limits = Limits()):
        super().__init__(address, Handler)
        self.detectors, self.revision, self.limits = detectors, revision, limits
        self.lock = threading.Lock()
        self.slots = threading.BoundedSemaphore(MAX_WAITING)


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    @property
    def app(self) -> NerServer:
        return cast(NerServer, self.server)

    def log_message(self, format, *args):  # the default line has the client address and path; we write our own
        pass

    def _send(self, status: int, body: dict, started: float, note: str = ""):
        raw = json.dumps(body, ensure_ascii=True, separators=(",", ":")).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)
        print(f"{self.command} {self.path.split('?')[0]} {status} {int((time.perf_counter() - started) * 1000)}ms {note}".strip(),
              file=sys.stderr, flush=True)

    def do_GET(self):
        started = time.perf_counter()
        if self.path == "/health":
            return self._send(200, {"status": "ok"}, started)
        if self.path == "/v1/info":
            from .detectors import MODEL_NAMES
            lim = self.app.limits
            return self._send(200, {"service": SERVICE_VERSION, "contract": CONTRACT_VERSION, "revision": self.app.revision,
                                    "models": list(MODEL_NAMES), "offsets": "utf-16",
                                    "limits": {"items": lim.max_items, "text_chars": lim.max_text_chars, "total_chars": lim.max_total_chars}}, started)
        self._send(404, {"error": "not_found"}, started)

    def do_POST(self):
        started = time.perf_counter()
        if self.path != "/v1/detect":
            return self._send(404, {"error": "not_found"}, started)
        try:
            length = int(self.headers.get("Content-Length", ""))
        except ValueError:
            return self._send(411, {"error": "length_required"}, started)
        if length < 0 or length > self.app.limits.max_body_bytes:
            self.close_connection = True  # do not read a body we refuse
            return self._send(413, {"error": "body_too_large"}, started)
        raw = self.rfile.read(length)
        try:
            payload = json.loads(raw)
        except (ValueError, RecursionError):
            return self._send(400, {"error": "invalid_json"}, started)
        if not self.app.slots.acquire(blocking=False):
            return self._send(503, {"error": "busy"}, started)
        try:
            with self.app.lock:
                answer = detect(payload, self.app.detectors, self.app.revision, self.app.limits)
        except ApiError as exc:
            return self._send(exc.status, {"error": exc.code}, started)
        except Exception as exc:  # noqa: BLE001 - the message of an inference error may quote the text
            print(f"error {type(exc).__name__}", file=sys.stderr, flush=True)
            return self._send(500, {"error": "internal"}, started)
        finally:
            self.app.slots.release()
        items = answer["items"]
        self._send(200, answer, started, f"items={len(items)} chars={sum(len(i['text']) for i in payload['items'])}")


def main() -> None:
    from .detectors import Detectors

    models_dir = os.environ.get("NER_MODELS_DIR", "/opt/ner")
    threads = int(os.environ.get("NER_THREADS", "2"))
    port = int(os.environ.get("NER_PORT", "8080"))
    started = time.perf_counter()
    detectors = Detectors(models_dir, threads=threads)
    revision = revision_of(Path(os.environ.get("NER_LOCK", "/srv/ner/models.lock.json")))
    print(f"models loaded in {time.perf_counter() - started:.1f}s revision={revision} threads={threads}", file=sys.stderr, flush=True)
    NerServer((os.environ.get("NER_HOST", "0.0.0.0"), port), detectors, revision).serve_forever()


if __name__ == "__main__":
    main()
