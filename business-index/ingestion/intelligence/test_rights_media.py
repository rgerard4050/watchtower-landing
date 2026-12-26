"""Rights/provenance regression for media.check_media using temp fixtures only.

Uses CC-BY/PD-zero fixtures and a 1x1 JPEG in throwaway temp dirs; never touches
the canonical DB or real launch-cohort/SEA evidence. No published data.
"""
import hashlib
import json
import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import media
import audit

JPEG = b"\xff\xd8\xff\xe0" + b"JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00" + b"\xff\xd9"


def sha(b):
    return hashlib.sha256(b).hexdigest()


def _db():
    c = sqlite3.connect(":memory:")
    c.execute("CREATE TABLE media(sha text primary key,id text,path text,license text,"
              "source text,credit text,expires text,kind text,checked text,ok integer)")
    c.execute("CREATE TABLE issues(id text,field text,reason text,priority int,detail text,seen text,resolved text,"
              "UNIQUE(id,field,reason))")
    c.execute("CREATE TABLE facts(id text,field text,value text,source text,ref text,"
              "confidence int,observed text,verified text,kind text,fingerprint text)")
    return c


def _entry(i, lic, fname, sha_, kind="exterior", expires=None, grant=None, credit="Test", approved=True, brand=None, source="https://example.com"):
    e = {"id": i, "sha": sha_, "file": fname, "license": lic, "source": source, "credit": credit, "kind": kind}
    if expires:
        e["expires"] = expires
    if grant:
        e["grant"] = grant
    if approved is not None:
        e["approved"] = approved
    if brand is not None:
        e["brandApproval"] = brand
    return e


class RightsMediaTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)
        self.root = self.tmp / "root"
        self.priv = self.tmp / "private"
        self.root.mkdir()
        (self.priv / "media").mkdir(parents=True)
        self._patch = mock.patch.multiple(media, ROOT=self.root, PRIVATE=self.priv)
        self._patch.start()
        self._env = mock.patch.dict(os.environ, {"SENTINEL_PRIVATE_DIR": str(self.priv)})
        self._env.start()

    def tearDown(self):
        self._env.stop()
        self._patch.stop()
        self._tmp.cleanup()

    def _write(self, entries):
        (self.root / "rights.json").write_text("\ufeff" + json.dumps(entries), encoding="utf-8")

    def test_approval_expiry_conflict_rejection(self):
        good = JPEG
        entries = [
            _entry("id1", "https://creativecommons.org/licenses/by/4.0/", "j1.jpg", sha(good)),
            _entry("id2", "https://creativecommons.org/licenses/by/4.0/", "j2.jpg", sha(good), expires="2020-01-01"),
            _entry("id3", "https://example.com/license", "j3.jpg", sha(good)),
            _entry("id4", "https://creativecommons.org/licenses/by/4.0/", "j4.jpg", "0" * 64),
            _entry("id5", "https://creativecommons.org/licenses/by/4.0/", "j5.jpg", sha(good), kind="logo"),
            _entry("id6", "https://creativecommons.org/licenses/by/4.0/", "missing.jpg", sha(good)),
            _entry("id7", "https://creativecommons.org/licenses/by/4.0/", "j7.jpg", sha(good), kind="logo", brand=False),
        ]
        for e in entries:
            if e["file"].startswith("j") and e["file"] != "missing.jpg":
                (self.priv / "media" / e["file"]).write_bytes(good)
        self._write(entries)
        data = {f"id{i}": {} for i in range(1, 8)}
        c = _db()
        public = media.check_media(c, data)
        reasons = {r[0] for r in c.execute("SELECT reason FROM issues")}
        self.assertIn("id1", public)
        self.assertNotIn("id2", public)
        self.assertIn("unavailable or expired", reasons)
        self.assertNotIn("id3", public, "non-CC license without grant must be rejected")
        self.assertNotIn("id4", public)
        self.assertIn("checksum or format mismatch", reasons)
        self.assertNotIn("id5", public)
        self.assertNotIn("id7", public, "logo without brandApproval must be rejected")
        self.assertNotIn("id6", public)
        ok = c.execute("SELECT count(*) FROM media WHERE ok=1").fetchone()[0]
        self.assertEqual(ok, 1, "expected exactly 1 licensed media")

    def test_fail_closed_when_rights_missing(self):
        c = _db()
        with self.assertRaises(FileNotFoundError):
            media.check_media(c, {"id1": {}})

    def test_private_rights_override(self):
        good = JPEG
        (self.priv / "media" / "p1.jpg").write_bytes(good)
        (self.priv / "rights.json").write_text(json.dumps([_entry("pid1", "https://creativecommons.org/publicdomain/zero/1.0/", "p1.jpg", sha(good))]), encoding="utf-8")
        self._write([])
        c = _db()
        public = media.check_media(c, {"pid1": {}})
        self.assertIn("pid1", public, "private rights override should be honored")

    def test_private_dir_override_dynamic(self):
        # check_media must honor a post-import SENTINEL_PRIVATE_DIR override via
        # audit.get_private_dir(), not the import-bound media.PRIVATE attribute.
        good = JPEG
        other = self.tmp / "other-private"
        (other / "media").mkdir(parents=True)
        (other / "media" / "od1.jpg").write_bytes(good)
        (other / "rights.json").write_text(json.dumps([_entry("od1", "https://creativecommons.org/publicdomain/zero/1.0/", "od1.jpg", sha(good))]), encoding="utf-8")
        (self.priv / "rights.json").write_text(json.dumps([_entry("id1", "https://creativecommons.org/publicdomain/zero/1.0/", "p1.jpg", sha(good))]), encoding="utf-8")
        (self.priv / "media" / "p1.jpg").write_bytes(good)
        self._write([])
        with mock.patch.dict(os.environ, {"SENTINEL_PRIVATE_DIR": str(other)}):
            c = _db()
            public = media.check_media(c, {"od1": {}, "id1": {}})
        self.assertIn("od1", public, "check_media should honor the post-import private override")
        self.assertNotIn("id1", public, "check_media should not use the stale import-bound media.PRIVATE")
        self.assertEqual(str(media.PRIVATE), str(self.priv), "media.PRIVATE attribute stays import-bound")


if __name__ == "__main__":
    unittest.main()