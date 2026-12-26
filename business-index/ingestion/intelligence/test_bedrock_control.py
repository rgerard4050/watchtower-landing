from contextlib import closing
import json
import sqlite3
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier
from unittest.mock import patch

import test_aws_offline as fixtures
import credential_validation as cv
from bedrock_control import CapturedConverse, SpendingLedger, rehearse

VALID = '[{"id":"a","proposed_label":"tech","confidence":80,"abstain":false,"quote":"test","start":0,"end":4}]'


def reply(text=VALID, count=100):
    return json.dumps(dict(stopReason="end_turn", usage=dict(inputTokens=count, outputTokens=10,
                      totalTokens=count+10), output=dict(message=dict(role="assistant", content=[dict(text=text)]))))


class ControlTests(unittest.TestCase):
    def setUp(self):
        fixtures.OfflineTests.setUp(self)
        self.path = self.db.with_name("test.spend.sqlite")
        self.s = SpendingLedger.initialize(self.path, prior_nano=0)
        self.p = self.plan.prepare(self.src, self.labels)
        draft = Path(__file__).resolve().parents[3]/"docs"/"sentinel-bi-iam-drafts.json"
        self.opts = dict(operator=dict(Account=cv.APPROVED_ACCOUNT, Arn=cv.APPROVED_OPERATOR_ARN),
                         classifier=dict(Account=cv.APPROVED_ACCOUNT,
                            Arn="arn:aws:sts::402954121682:assumed-role/SentinelBI-Classifier/test"),
                         trust=json.loads(draft.read_bytes())["classifier"]["trust_policy"],
                         approved_binding=self.p["binding"], retrieval_nano=0)

    def run_batch(self, *responses, batch="one", **opts):
        return rehearse(self.plan, self.s, self.r, batch, self.db, self.src,
                         CapturedConverse(self.p["request"], responses), **(self.opts | opts))

    def test_success_reopen_and_replay(self):
        before = self.db.read_bytes()
        self.assertEqual(self.run_batch(reply()), "valid")
        totals = SpendingLedger(self.path).totals()
        self.assertEqual(totals["known_estimate_nano"], 230)
        self.assertEqual(totals["committed_nano"], self.plan.maximum())
        self.assertEqual(totals["pending"], 0)
        self.assertEqual(before, self.db.read_bytes())
        with self.assertRaises(PermissionError):
            self.run_batch(reply())
        with self.assertRaises(sqlite3.IntegrityError):
            self.s.reserve("one", self.p["binding"], self.plan)

    def test_retry_and_quarantine(self):
        self.assertEqual(self.run_batch(reply("{"), reply()), "quarantine")
        self.assertEqual(self.run_batch(reply("{"), reply("[]"), batch="two"), "quarantine")
        self.assertEqual(self.s.totals()["known_estimate_nano"], 460)
        self.assertEqual(self.s.totals()["committed_nano"], self.plan.maximum()*2)

    def test_unexpected_usage_blocks_restart(self):
        with self.assertRaises(ValueError):
            self.run_batch(reply(count=4097))
        self.s = SpendingLedger(self.path)
        self.assertEqual(self.s.totals()["pending"], 1)
        with self.assertRaises(PermissionError):
            self.run_batch(reply(), batch="two")

    def test_timeout_does_not_release(self):
        with patch.object(CapturedConverse, "converse", side_effect=TimeoutError):
            with self.assertRaises(TimeoutError):
                self.run_batch()
        self.assertEqual(self.s.totals()["committed_nano"], self.plan.maximum())

    def test_fail_closed(self):
        for opts in [dict(operator=self.opts["classifier"]), dict(classifier=self.opts["operator"]),
                     dict(trust={}), dict(approved_binding="unapproved"), dict(retrieval_nano=None)]:
            with self.assertRaises((ValueError, PermissionError)):
                self.run_batch(reply(), **opts)
        with self.assertRaises(PermissionError):
            rehearse(self.plan, self.s, self.r, "one", self.db, self.src, object(), **self.opts)
        self.assertEqual(self.s.totals()["committed_nano"], 0)

    def test_boundary(self):
        self.s = SpendingLedger.initialize(self.path.with_name("limit.spend.sqlite"),
                                            prior_nano=50_000_000-self.plan.maximum())
        self.run_batch(reply())
        self.assertEqual(self.s.totals()["remaining_nano"], 0)
        with self.assertRaises(ValueError):
            self.run_batch(reply(), batch="two")

    def test_concurrent_reservations(self):
        barrier = Barrier(2)
        def reserve(batch):
            other = SpendingLedger(self.path)
            barrier.wait(timeout=5)
            try:
                other.reserve(batch, self.p["binding"], self.plan)
                return True
            except PermissionError:
                return False
        with ThreadPoolExecutor(2) as pool:
            self.assertEqual(sum(pool.map(reserve, ["a","b"])), 1)
        self.assertEqual(self.s.totals()["pending"], 1)

    def test_isolation(self):
        with self.assertRaises(ValueError):
            SpendingLedger.initialize(self.db, prior_nano=0)
        with self.assertRaises(FileExistsError):
            SpendingLedger.initialize(self.path, prior_nano=0)
        with self.assertRaises(FileNotFoundError):
            SpendingLedger(self.path.with_name("lost.spend.sqlite")).totals()
        self.s.reserve("a", self.p["binding"], self.plan)
        with closing(sqlite3.connect(self.path)) as db, db, self.assertRaises(sqlite3.IntegrityError):
            db.execute("DELETE FROM holds")

