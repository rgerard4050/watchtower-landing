"""Disposable authenticated loopback integration tests."""
import http.client
import json
import os
import sqlite3
import subprocess
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

import audit
import dashboard
from classification_review import Review, digest


class ConsoleTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.enterContext(patch.dict(os.environ, SENTINEL_PRIVATE_DIR=str(root)))
        self.path = root / "evidence.sqlite"
        db = audit.connect(root)
        db.execute("INSERT INTO originals VALUES('a','s','fixture',?,'now')",
                   (json.dumps({"industry": "other"}),))
        db.commit()
        db.close()
        self.original = self.path.read_bytes()
        (root / "operator.key").write_text("fixture-key")
        (root / "classification-labels.json").write_text('["tech","other"]')
        self.r = Review(["tech", "other"], root / "classification.review.sqlite")
        self.addCleanup(self.r.db.close)
        text = "<b>fixture</b>"
        self.src = {"a": dict(text=text, sha256=digest(text), url="https://example.org/",
                              captured_at="2026-12-01T10:00:00Z")}
        self.claim = dict(id="a", proposed_label="tech", confidence=91,
                          quote=text, start=0, end=len(text), abstain=False)
        self.usage = dict(input_tokens=4, output_tokens=2, latency_ms=30,
                          inference_nano=10, retrieval_nano=None)
        self.ingest("first")
        server = dashboard.ThreadingHTTPServer(("127.0.0.1", 0), dashboard.Console)
        self.addCleanup(server.server_close)
        self.host = "127.0.0.1:" + str(server.server_port)
        self.enterContext(patch.object(dashboard, "HOST", self.host))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.shutdown)

    def ingest(self, batch, raw=None):
        return self.r.ingest(batch, self.path, self.src,
                             raw if raw is not None else json.dumps([self.claim]), self.usage)

    def request(self, query="", decision=None, auth=True, origin=True, expected=200):
        headers = {"Content-Type": "application/json"}
        if auth:
            headers["Authorization"] = "Bearer fixture-key"
        if origin:
            headers["Origin"] = "http://" + self.host
        c = http.client.HTTPConnection(self.host, timeout=5)
        try:
            c.request("POST" if decision else "GET", "/classifications" + query,
                      json.dumps(decision) if decision else None, headers)
            response = c.getresponse()
            self.assertEqual(response.status, expected)
            self.assertEqual(response.getheader("Cache-Control"), "no-store")
            if expected == 200:
                return json.loads(response.read())
        finally:
            c.close()

    def test_access_and_decisions(self):
        req = dict(action="approve", batch="first", item="a")
        self.request(auth=False, expected=401)
        self.request(decision=req, auth=False, expected=401)
        self.request(decision=req, origin=False, expected=403)
        self.request(decision=dict(req, path="other"), expected=409)
        self.ingest("second")
        self.request(decision=req)
        self.assertTrue(self.request()["rows"][0]["stale"])
        self.request(decision=dict(req, batch="second"), expected=409)
        self.request(decision=dict(req, action="undo"))
        self.assertEqual(self.request("?view=history")["count"], 2)
        for action in ("reject", "defer"):
            self.ingest(action)
            self.request(decision=dict(req, batch=action, action=action))
        self.assertEqual(self.original, self.path.read_bytes())

    def test_queues(self):
        for i in range(11):
            self.ingest(str(i))
        self.assertEqual(len(self.request("?page=2")["rows"]), 2)
        self.ingest("bad", "{")
        self.ingest("bad", "[]")
        self.assertEqual(self.request("?view=quarantine")["rows"][0]["status"], "quarantine")
        self.claim.update(abstain=True, proposed_label=None, confidence=0, quote="", start=None, end=None)
        self.ingest("empty")
        data = self.request("?view=abstain")
        self.assertEqual((data["count"], data["tokens"], data["known"], data["missing"]),
                         (1, 90, "150", True))
        self.request(decision=dict(batch="empty", item="a", action="approve"), expected=409)

    def test_live_read_sees_committed_wal(self):
        writer = sqlite3.connect(self.path)
        self.addCleanup(writer.close)
        with writer:
            writer.execute("INSERT INTO facts(id,field,value,kind) VALUES('a','industry',?,'correction')",
                           (json.dumps("tech"),))
        c = http.client.HTTPConnection(self.host, timeout=5)
        self.addCleanup(c.close)
        c.request("GET", "/record/a", headers={"Authorization":"Bearer fixture-key"})
        response = c.getresponse()
        self.assertEqual(response.status, 200)
        self.assertEqual(json.loads(response.read())["current"]["industry"], "tech")
        self.assertTrue(self.request()["rows"][0]["stale"])

    def test_browser(self):
        subprocess.run(["node", "test-classification.cjs", self.host], check=True,
                       cwd=Path(__file__).parent, timeout=55)
        self.assertEqual(self.original, self.path.read_bytes())
