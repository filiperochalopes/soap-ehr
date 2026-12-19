"""The HTTP layer with fake detectors and a real socket. Invented text only."""
import contextlib
import http.client
import io
import json
import threading
import time
import unittest

from ner_service.api import Limits
from ner_service.server import NerServer
from tests.test_api import FakeDetectors


class Serving:
    def __init__(self, detectors, limits=Limits()):
        self.server = NerServer(("127.0.0.1", 0), detectors, "rev1", limits)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)

    def __enter__(self):
        self.thread.start()
        return self

    def __exit__(self, *exc):
        self.server.shutdown()
        self.server.server_close()

    def call(self, method, path, body=None, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        raw = body if isinstance(body, (bytes, type(None))) else json.dumps(body).encode()
        conn.request(method, path, body=raw, headers=headers or ({"Content-Type": "application/json"} if raw else {}))
        response = conn.getresponse()
        data = response.read()
        conn.close()
        return response.status, (json.loads(data) if data else {})


class Slow(FakeDetectors):
    def predict(self, text):
        time.sleep(0.4)
        return super().predict(text)


class Boom:
    def predict(self, text):
        raise ValueError("model failed on: Zolmo Idenor 123.456.789-09")


class Server(unittest.TestCase):
    def test_health_info_and_detect(self):
        with Serving(FakeDetectors()) as s:
            self.assertEqual(s.call("GET", "/health"), (200, {"status": "ok"}))
            status, info = s.call("GET", "/v1/info")
            self.assertEqual((status, info["offsets"], info["revision"], info["models"]), (200, "utf-16", "rev1", ["bertimbau", "noharm"]))
            status, body = s.call("POST", "/v1/detect", {"items": [{"id": "a", "text": "Veio Zolmo."}]})
            self.assertEqual(status, 200)
            self.assertEqual(body["items"][0]["models"]["bertimbau"][0]["start"], 5)

    def test_bad_requests(self):
        with Serving(FakeDetectors(), Limits(max_body_bytes=200)) as s:
            self.assertEqual(s.call("POST", "/v1/detect", b"{not json"), (400, {"error": "invalid_json"}))
            self.assertEqual(s.call("POST", "/v1/detect", {"items": []})[1], {"error": "invalid_request"})
            self.assertEqual(s.call("POST", "/v1/detect", {"items": [{"id": "a", "text": "x" * 500}]}), (413, {"error": "body_too_large"}))
            self.assertEqual(s.call("GET", "/nada"), (404, {"error": "not_found"}))
            self.assertEqual(s.call("POST", "/health", b"{}")[0], 404)

    def test_an_internal_error_is_generic_and_never_logged_with_the_message(self):
        err = io.StringIO()
        with Serving(Boom()) as s, contextlib.redirect_stderr(err):
            status, body = s.call("POST", "/v1/detect", {"items": [{"id": "a", "text": "Veio Zolmo Idenor."}]})
        self.assertEqual((status, body), (500, {"error": "internal"}))
        for forbidden in ("Zolmo", "Idenor", "123.456"):
            self.assertNotIn(forbidden, err.getvalue())
        self.assertIn("error ValueError", err.getvalue())

    def test_the_access_line_has_counts_and_no_text(self):
        err = io.StringIO()
        with Serving(FakeDetectors()) as s, contextlib.redirect_stderr(err):
            s.call("POST", "/v1/detect", {"items": [{"id": "ident-secreto", "text": "Veio Zolmo."}]})
        line = err.getvalue()
        self.assertIn("POST /v1/detect 200", line)
        self.assertIn("items=1 chars=11", line)
        self.assertNotIn("Zolmo", line)
        self.assertNotIn("ident-secreto", line)

    def test_a_full_queue_answers_busy_instead_of_waiting(self):
        with Serving(Slow()) as s:
            s.server.slots = threading.BoundedSemaphore(1)
            results = []
            first = threading.Thread(target=lambda: results.append(s.call("POST", "/v1/detect", {"items": [{"id": "a", "text": "Veio Zolmo."}]})[0]))
            first.start()
            time.sleep(0.15)
            self.assertEqual(s.call("POST", "/v1/detect", {"items": [{"id": "b", "text": "Veio Zolmo."}]}), (503, {"error": "busy"}))
            first.join()
            self.assertEqual(results, [200])


if __name__ == "__main__":
    unittest.main()
