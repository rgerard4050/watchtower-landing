import json
import threading
from concurrent.futures import ThreadPoolExecutor
import sqlite3
import tempfile
import unittest
from pathlib import Path
from classification_review import Review, digest, snapshot, validate


class Tests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "fixture.sqlite"
        c = sqlite3.connect(self.path)
        c.executescript("""
          CREATE TABLE originals(id TEXT PRIMARY KEY,data TEXT);
          CREATE TABLE facts(seq INTEGER PRIMARY KEY,id TEXT,field TEXT,value TEXT,kind TEXT);
          INSERT INTO originals VALUES('a','{"industry":"other"}'),('b','{"industry":"care"}');
          INSERT INTO facts VALUES(1,'a','industry','"retail"','correction'),
             (2,'a','industry','"care"','accepted'),(3,'a','industry','"tech"','undo'),
             (4,'a','industry','"pet"','candidate');
        """)
        c.close()
        self.before = self.path.read_bytes()
        self.ledger = Path(tmp.name) / "test.review.sqlite"
        self.labels = {"tech", "care", "pet", "retail"}
        self.r = Review(self.labels, self.ledger)
        self.addCleanup(self.r.db.close)
        self.src = {k: dict(text=t, sha256=digest(t), url="https://example.org/"+k)
                    for k, t in [('a', '\U0001f43e Dog baths'), ('b', 'Head Start')]}
        self.rows = [
            dict(id="a", proposed_label="pet", confidence=94, abstain=False,
                 quote="Dog baths", start=2, end=11),
            dict(id="b", proposed_label=None, confidence=0, abstain=True,
                 quote="", start=None, end=None)]
        self.usage = dict(input_tokens=10, output_tokens=7, latency_ms=45,
                          inference_nano=12, retrieval_nano=None)

    def ingest(self, raw=None):
        return self.r.ingest("batch", self.path, self.src,
                             json.dumps(self.rows) if raw is None else raw, self.usage)

    def test_readonly_snapshot_and_undo(self):
        self.assertEqual(snapshot(self.path, self.src), {"a":"tech", "b":"care"})
        self.ingest()
        self.r.decide("batch","a","operator","approve",self.path)
        self.assertEqual(self.path.read_bytes(), self.before)
        self.assertEqual([p["item"] for p in self.r.pending("batch")], ["b"])
        self.assertEqual(list(self.r.events("batch"))[-1]["reviewer"], "operator")

    def test_schema(self):
        for change in [dict(id="b"), dict(id="c"), dict(confidence=True),
                       dict(confidence=101), dict(confidence=-1), dict(confidence=1.2),
                       dict(abstain=0), dict(extra=True), dict(proposed_label="unknown"),
                       dict(quote="dog baths"), dict(start=True), dict(end=12),
                       dict(start=-1), dict(quote=""), dict(abstain=True)]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                validate(json.dumps([dict(self.rows[0], **change),self.rows[1]]),self.src,self.labels)
        for raw in ["{}", "[]", "null", "prose []", '[{"x":1,"x":2},{}]',
                    json.dumps(self.rows).replace("94", "NaN")]:
            with self.assertRaises(ValueError):
                validate(raw,self.src,self.labels)

    def test_atomic_quarantine(self):
        self.rows[1]["confidence"] = 1
        self.assertEqual(self.ingest(), "retry")
        self.assertEqual(self.ingest("{"), "quarantine")
        self.assertEqual(self.ingest(), "retry")
        with self.assertRaises(ValueError):
            self.ingest("different")
        self.assertEqual(self.r.pending("batch"), [])
        self.assertEqual(self.r.metrics("batch")["records"], 0)
        self.assertIsNone(self.r.metrics("batch")["precision"])

    def test_retry_and_metrics(self):
        self.ingest("broken")
        self.usage["retrieval_nano"] = 0
        self.assertEqual(self.ingest(),"valid")
        m = self.r.metrics("batch",{"a":"pet","b":"care"})
        self.assertEqual([m[k] for k in ("input_tokens","output_tokens","latency_ms",
                          "retries","precision","agreement","abstention_rate","total_nano")],
                         [20,14,90,1,1,.5,.5,None])
        self.assertEqual(self.r.metrics("batch",{"a":"care"})["precision"],0)
        self.assertEqual(self.ingest(), "valid")

    def test_matches_held_out_of_queue(self):
        self.rows[0]["proposed_label"] = "tech"
        self.usage["retrieval_nano"] = 3
        self.ingest()
        self.assertEqual(self.r.metrics("batch")["total_nano"],15)
        self.assertEqual([e["state"] for e in self.r.pending("batch")],["abstain"])

    def test_review_controls(self):
        self.ingest()
        for key,actor,action in [('b','op','approve'),('a',' ','reject'),
                                 ('a','op','publish'),('missing','op','defer')]:
            with self.assertRaises(ValueError):
                self.r.decide("batch",key,actor,action,self.path)
        self.r.decide("batch","a","op","reject",self.path)
        with self.assertRaises(ValueError):
            self.r.decide("batch","a","op","approve",self.path)

    def test_stale_decision(self):
        self.ingest()
        c = sqlite3.connect(self.path)
        c.execute("INSERT INTO facts VALUES(5,'a','industry','\"care\"','correction')")
        c.commit()
        c.close()
        with self.assertRaisesRegex(ValueError,"stale"):
            self.r.decide("batch","a","op","approve",self.path)

    def test_tamper(self):
        self.ingest("bad")
        self.src["a"]["text"] += "!"
        with self.assertRaisesRegex(ValueError,"hash"):
            self.ingest()
        self.src["a"]["sha256"] = digest(self.src["a"]["text"])
        with self.assertRaisesRegex(ValueError,"changed"):
            self.ingest()

    def test_immutable_events(self):
        self.ingest()
        for sql in ["UPDATE journal SET item='x'", "DELETE FROM journal",
                    "INSERT OR REPLACE INTO journal SELECT * FROM journal"]:
            with self.assertRaises(sqlite3.IntegrityError):
                self.r.db.execute(sql)
            self.r.db.rollback()
        self.r.db.close()
        check = Review(self.labels,self.ledger)
        self.addCleanup(check.db.close)
        self.assertEqual(len(list(check.events("batch"))),3)

    def test_no_source_as_ledger(self):
        with self.assertRaises(ValueError):
            Review(self.labels,self.path)
        self.assertEqual(self.path.read_bytes(),self.before)

    def test_rollback_mid_batch(self):
        self.r.db.execute("""CREATE TRIGGER fail_second BEFORE INSERT ON journal
            WHEN new.item='b' BEGIN SELECT RAISE(ABORT,'stop'); END""")
        with self.assertRaises(sqlite3.IntegrityError):
            self.ingest()
        self.assertEqual(list(self.r.events("batch")),[])

    def batch(self, name):
        return self.r.ingest(name, self.path, self.src, json.dumps(self.rows), self.usage)

    def act(self, name, action):
        self.r.decide(name, "a", "op", action, self.path)

    def test_cross_batch_and_undo(self):
        self.ingest()
        self.batch("old")
        self.act("batch", "approve")
        with self.assertRaisesRegex(ValueError, "stale"):
            self.act("old", "reject")
        self.batch("same")
        self.assertEqual(self.r.metrics("same")["matches"], 1)
        self.rows[0]["proposed_label"] = "care"
        self.batch("during")
        self.r.undo("batch", "a", "op")
        self.r.undo("batch", "a", "op")
        for name in ("old", "during"):
            with self.assertRaisesRegex(ValueError, "stale"):
                self.act(name, "approve")
        self.rows[0]["proposed_label"] = "pet"
        self.batch("again")
        self.act("again", "approve")
        with self.assertRaisesRegex(ValueError, "stale"):
            self.act("during", "approve")
        self.assertEqual(self.r.metrics("again")["effective"], 1)
        self.assertEqual(self.path.read_bytes(), self.before)

    def test_canonical_round_trip(self):
        self.ingest()
        c = sqlite3.connect(self.path)
        self.addCleanup(c.close)
        with c:
            for label in ("care", "tech"):
                c.execute("INSERT INTO facts(id,field,value,kind) VALUES('a','industry',?,'correction')",
                          (json.dumps(label),))
        with self.assertRaisesRegex(ValueError, "stale"):
            self.act("batch", "approve")

    def test_concurrent_refresh_before_decision_append(self):
        from unittest.mock import patch
        writer = sqlite3.connect(self.path)
        self.addCleanup(writer.close)
        self.assertEqual(writer.execute("PRAGMA journal_mode=WAL").fetchone()[0], "wal")
        self.ingest()
        before = list(self.r.events("batch"))
        append = self.r._append

        def refresh_then_append(*args):
            self.assertTrue(self.r.db.in_transaction)
            with writer:
                writer.execute("INSERT INTO facts(id,field,value,kind) "
                               "VALUES('a','industry',?,'correction')", (json.dumps("care"),))
            return append(*args)

        with patch.object(self.r, "_append", refresh_then_append):
            with self.assertRaisesRegex(ValueError, "^stale proposal$"):
                self.act("batch", "approve")
        self.assertEqual(snapshot(self.path, ["a"]), {"a": "care"})
        self.assertFalse(self.r.db.in_transaction)
        self.assertEqual(list(self.r.events("batch")), before)
        for path in (None, self.path):
            metrics = self.r.metrics("batch", path=path)
            self.assertEqual((metrics["decisions"], metrics["effective"]), (0, 0))

    def test_refresh_during_decision_insert(self):
        writer = sqlite3.connect(self.path)
        self.addCleanup(writer.close)
        self.ingest()
        before = list(self.r.events("batch"))

        def refresh():
            with writer:
                writer.execute("INSERT INTO facts(id,field,value,kind) "
                               "VALUES('a','industry',?,'undo')", (json.dumps("tech"),))
            return 1

        self.r.db.create_function("refresh_fixture", 0, refresh)
        self.r.db.execute("""CREATE TEMP TRIGGER race AFTER INSERT ON journal
            WHEN NEW.kind='decision' BEGIN SELECT refresh_fixture(); END""")
        with self.assertRaisesRegex(ValueError, "^stale proposal$"):
            self.act("batch", "approve")
        self.assertEqual(list(self.r.events("batch")), before)
        self.assertEqual(self.r.metrics("batch", path=self.path)["stale"], 1)

    def test_supersession_and_undo(self):
        self.ingest()
        self.act("batch", "approve")
        self.rows[0]["proposed_label"] = "tech"
        self.batch("second")
        self.assertEqual(self.r.pending("second")[0]["original"], "pet")
        self.act("second", "approve")
        self.assertEqual(self.r.metrics("batch")["effective"], 0)
        self.assertEqual(self.r.metrics("second")["effective"], 1)
        self.r.undo("second", "a", "op")
        self.assertEqual(self.r.metrics("batch")["effective"], 1)
        self.assertEqual(self.r.metrics("second")["effective"], 0)
        self.act("second", "approve")
        self.assertEqual(self.r.metrics("second")["undone"], 1)

    def test_canonical_priority(self):
        self.ingest()
        self.act("batch", "approve")
        self.rows[0]["proposed_label"] = "tech"
        self.batch("pending")
        c = sqlite3.connect(self.path)
        self.addCleanup(c.close)
        with c:
            c.execute("UPDATE originals SET data='{}' WHERE id='a'")
        self.assertEqual(self.r.metrics("pending", path=self.path)["stale"], 1)
        self.assertEqual(self.r.metrics("batch", path=self.path)["effective"], 0)
        self.batch("new")
        self.assertEqual(self.r.metrics("new")["matches"], 1)
        with self.assertRaisesRegex(ValueError, "matching"):
            self.act("new", "approve")

    def test_recover_after_failed_ingest(self):
        self.r.db.execute("""CREATE TRIGGER stop BEFORE INSERT ON journal
            WHEN new.kind='proposal' BEGIN SELECT RAISE(ABORT,'stop'); END""")
        with self.assertRaises(sqlite3.IntegrityError):
            self.ingest()
        self.r.db.execute("DROP TRIGGER stop")
        self.ingest()
        self.assertEqual(self.r.metrics("batch")["inference_nano"], 12)
        self.act("batch", "defer")
        self.assertEqual(self.r.metrics("batch")["deferred"], 1)
        self.assertEqual(self.r.metrics("batch")["pending"], 1)

    def test_legacy_and_taxonomy(self):
        with self.r.db:
            self.r._append("legacy", "proposal", "a",
                           dict(self.rows[0], state="diff", original="tech"))
            self.r._append("legacy", "decision", "a", dict(decision="approve", reviewer="op"))
        self.assertEqual(self.r.metrics("legacy")["effective"], 0)
        self.assertEqual(self.r.metrics("legacy", path=self.path)["effective"], 0)
        self.ingest()
        with self.assertRaisesRegex(ValueError, "taxonomy"):
            Review(self.labels | {"new"}, self.ledger)
        self.r.taxonomy = "changed"
        self.assertEqual(self.r.metrics("batch", path=self.path)["stale"], 2)
        with self.assertRaisesRegex(ValueError, "stale"):
            self.act("batch", "approve")

    def test_legacy_file_rejected(self):
        old = self.ledger.with_name("legacy.review.sqlite")
        c = sqlite3.connect(old)
        c.executescript("PRAGMA application_id=13579024; CREATE TABLE journal(seq INTEGER PRIMARY KEY);")
        c.close()
        before = old.read_bytes()
        with self.assertRaisesRegex(ValueError, "legacy"):
            Review(self.labels, old)
        self.assertEqual(old.read_bytes(), before)

    def test_replace_external_connection(self):
        self.ingest()
        c = sqlite3.connect(self.ledger)
        self.addCleanup(c.close)
        c.execute("PRAGMA recursive_triggers=OFF")
        with self.assertRaises(sqlite3.IntegrityError):
            c.execute("INSERT OR REPLACE INTO journal SELECT * FROM journal")

    def test_canonical_connection(self):
        from unittest.mock import patch
        connect = sqlite3.connect
        traces = []
        def observed(database, **options):
            self.assertTrue(database.endswith("?mode=ro"))
            self.assertTrue(options["uri"])
            db = connect(database, **options)
            db.set_trace_callback(traces.append)
            return db
        with patch("classification_review.sqlite3.connect", observed):
            self.ingest()
            self.act("batch", "approve")
        self.assertEqual(traces.count("PRAGMA query_only=ON"), 4)
        self.assertEqual(self.path.read_bytes(), self.before)

    def test_mixed_metrics(self):
        self.ingest()
        self.act("batch", "approve")
        self.act("batch", "approve")
        self.r.decide("batch", "b", "op", "reject", self.path)
        fields = ("accepted", "rejected", "pending", "undone", "effective", "decisions")
        def counts():
            m = self.r.metrics("batch")
            return tuple(m[k] for k in fields)
        self.assertEqual(counts(), (1, 1, 0, 0, 1, 2))
        self.r.undo("batch", "a", "op")
        self.assertEqual(counts(), (0, 1, 0, 1, 0, 2))
        self.assertEqual(self.r.metrics("batch")["historical_accepted"], 1)
        self.batch("next")
        self.assertEqual(self.r.metrics("next")["pending"], 2)
        self.assertEqual(counts(), (0, 1, 0, 1, 0, 2))

    def test_empty_and_replay(self):
        self.assertEqual(self.r.metrics("empty")["total_nano"], 0)
        self.usage.update(inference_nano=2**57, retrieval_nano=3)
        for _ in range(2):
            self.assertEqual(self.ingest("{"), "retry")
        self.ingest()
        self.act("batch", "reject")
        self.r.db.close()
        self.r = Review(self.labels, self.ledger)
        self.addCleanup(self.r.db.close)
        self.assertEqual(self.ingest(), "valid")
        self.assertEqual(self.ingest("{"), "retry")
        self.assertEqual(self.r.metrics("batch")["total_nano"], 2*(2**57+3))
        self.assertEqual(len(list(self.r.events("batch"))), 5)
        self.usage["retrieval_nano"] += 1
        with self.assertRaises(ValueError):
            self.ingest()
        self.usage["retrieval_nano"] -= 1
        self.rows[0]["confidence"] -= 1
        with self.assertRaises(ValueError):
            self.ingest()
        self.batch("fresh")
        self.act("fresh", "approve")

    def test_race(self):
        from concurrent.futures import ThreadPoolExecutor
        from threading import Barrier
        gate = Barrier(2)
        self.ingest()
        self.batch("other")
        def run(name):
            r = Review(self.labels, self.ledger)
            try:
                gate.wait(timeout=10)
                r.decide(name, "a", name, "approve" if name == "batch" else "reject", self.path)
                return "ok"
            except ValueError as exc:
                return str(exc)
            finally:
                r.db.close()
        with ThreadPoolExecutor(2) as pool:
            self.assertCountEqual(pool.map(run, ["batch", "other"]), ["ok", "stale proposal"])

    def test_decision_rollback(self):
        self.ingest()
        self.r.db.execute("""CREATE TRIGGER stop AFTER INSERT ON journal
            WHEN new.kind='decision' BEGIN SELECT RAISE(ABORT,'stop'); END""")
        with self.assertRaises(sqlite3.IntegrityError):
            self.act("batch", "approve")
        self.assertEqual(len(self.r.pending("batch")), 2)
        self.r.db.execute("DROP TRIGGER stop")
        self.act("batch", "approve")

    def test_usage_validation(self):
        self.usage["input_tokens"] = -1
        with self.assertRaises(ValueError):
            self.ingest()
        self.assertFalse(list(self.r.events("batch")))


    def test_taxonomy_immutable_and_missing_guard(self):
        for sql in ("DELETE FROM taxonomy", "UPDATE taxonomy SET labels_sha256='x'",
                    "INSERT OR REPLACE INTO taxonomy VALUES(1,'x')"):
            with self.assertRaises(sqlite3.IntegrityError):
                self.r.db.execute(sql)
            self.r.db.rollback()
        self.r.db.execute("DROP TRIGGER taxonomy_delete")
        with self.assertRaisesRegex(ValueError, "guards"):
            Review(self.labels, self.ledger)

    def test_two_connections(self):
        def race(operation):
            barrier = threading.Barrier(2, timeout=10)
            def worker(i):
                r = Review(self.labels, self.ledger)
                try:
                    barrier.wait()
                    operation(r, i)
                    return "ok"
                except ValueError as exc:
                    return str(exc)
                finally:
                    r.db.close()
            with ThreadPoolExecutor(2) as pool:
                return list(pool.map(worker, range(2)))
        self.assertCountEqual(race(lambda r, i: r.ingest(
            "batch", self.path, self.src, json.dumps(self.rows, indent=i), self.usage)),
            ["ok", "closed batch or changed evidence"])
        self.assertCountEqual(race(lambda r, i: r.decide(
            "batch", "a", str(i), ("approve","reject")[i], self.path)),
            ["ok", "conflicting decision"])
        self.assertEqual(len(list(self.r.events("batch"))), 4)
        self.assertEqual(self.path.read_bytes(), self.before)

    def test_taxonomy(self):
        self.ingest()
        with self.assertRaisesRegex(ValueError, "taxonomy"):
            Review(self.labels | {"new"}, self.ledger)
        reopened = Review(sorted(self.labels), self.ledger)
        self.addCleanup(reopened.db.close)
        self.assertEqual(reopened.pending("batch"), self.r.pending("batch"))

    def test_parity_and_aba(self):
        from audit import effective
        self.ingest()
        c = sqlite3.connect(self.path)
        self.addCleanup(c.close)
        c.row_factory = sqlite3.Row
        for seq, kind, value in [(5,"correction","retail"),(6,"undo","tech"),
                                 (7,"accepted","care")]:
            c.execute("INSERT INTO facts VALUES(?,'a','industry',?,?)",
                      (seq,json.dumps(value),kind))
            c.commit()
            self.assertEqual(snapshot(self.path, ["a"])["a"], effective(c)["a"]["industry"])
        self.assertEqual(snapshot(self.path, ["a"])["a"], "tech")
        with self.assertRaisesRegex(ValueError, "stale"):
            self.r.decide("batch","a","op","approve",self.path)

    def test_partial_costs_and_attempt_history(self):
        for batch, first, second in [("x",None,12),("y",12,None)]:
            for raw, cost in [("broken",first),(json.dumps(self.rows),second)]:
                self.r.ingest(batch,self.path,self.src,raw,
                              dict(self.usage,inference_nano=cost,retrieval_nano=2))
            m = self.r.metrics(batch)
            self.assertEqual(m["known_total_nano"],16)
            self.assertTrue(m["has_missing_inference_cost"])
            self.assertFalse(m["has_missing_retrieval_cost"])
            self.assertIsNone(m["total_nano"])
            a,b,*_ = self.r.events(batch)
            self.assertTrue(a["reason"])
            self.assertEqual(a["response_sha256"],digest("broken"))
            self.assertEqual(b["response_sha256"],digest(json.dumps(self.rows)))

    def test_reserved_fields(self):
        for k in ("kind","item","at"):
            with self.assertRaisesRegex(ValueError,"reserved"):
                self.r._append("b","attempt","0",{k:"spoof"})
            self.r.db.execute("INSERT INTO journal VALUES(NULL,?,'attempt','0','now',?)",
                              (k,json.dumps({k:"spoof"})))
            with self.assertRaisesRegex(ValueError,"corrupt"):
                list(self.r.events(k))

    def test_unicode_spans(self):
        validate(json.dumps(self.rows),self.src,self.labels)
        self.rows[0].update(start=3,end=12)
        with self.assertRaisesRegex(ValueError,"span"):
            validate(json.dumps(self.rows),self.src,self.labels)
        self.src["a"]["text"] = "Dog\x00baths"
        self.rows[0].update(start=0,end=9,quote="Dog\x00baths")
        with self.assertRaisesRegex(ValueError,"control"):
            validate(json.dumps(self.rows),self.src,self.labels)

    def test_source_metadata(self):
        for change in [dict(source_id="b"),dict(url="https://example.org/a#x"),
                       dict(url="https://user:pw@example.org/")]:
            with self.assertRaises(ValueError):
                self.r.ingest("batch",self.path,dict(self.src,a=dict(self.src["a"],**change)),
                              json.dumps(self.rows),self.usage)
        self.assertFalse(list(self.r.events("batch")))



if __name__ == "__main__":
    unittest.main()
