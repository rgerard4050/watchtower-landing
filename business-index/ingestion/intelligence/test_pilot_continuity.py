import tempfile
import unittest
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

import pilot_continuity as pc
import bedrock_transport as bt


class ContinuityTests(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.enterContext(patch.object(pc, "ROOT", root))
        seal = pc.provision()
        self.enterContext(patch.object(pc, "APPROVED_SEAL", seal))
        self.path = root / "ledger" / "nova.spend.sqlite"
        self.ledger = pc.PilotLedger(self.path)
        self.binding = "a"*64

    def test_locked(self):
        self.ledger.verify_unused()
        self.assertEqual(pc.PLAN.maximum(), 491520)
        with self.assertRaises(PermissionError):
            pc.check_release(self.ledger, pc.PILOT, pc.PLAN, self.binding)
        with self.assertRaises(PermissionError):
            pc.PilotLedger.initialize(self.path, prior_nano=0)
        with self.assertRaises(FileExistsError):
            pc.provision()
        with self.assertRaises(PermissionError):
            pc.PilotLedger(pc.ROOT / "other.spend.sqlite")

    def test_changed_plan_and_replay(self):
        with patch.object(pc, "APPROVED_BINDING", self.binding):
            for plan in (replace(pc.PLAN, retries=1), replace(pc.PLAN, input_nano=59)):
                with self.assertRaises(PermissionError):
                    self.ledger.reserve(pc.PILOT, self.binding, plan)
            pc.check_release(self.ledger, pc.PILOT, pc.PLAN, self.binding)
            self.ledger.reserve(pc.PILOT, self.binding, pc.PLAN)
            self.ledger._finish(pc.PILOT, "valid", 1, 1, 1)
            self.assertEqual(self.ledger.totals()["committed_nano"], 491520)
            with self.assertRaises(PermissionError):
                pc.PilotLedger(self.path).verify_unused()

    def test_restore_in_place(self):
        original = self.path.read_bytes()
        with patch.object(pc, "APPROVED_BINDING", self.binding):
            self.ledger.reserve(pc.PILOT, self.binding, pc.PLAN)
        self.path.write_bytes(original)
        with self.assertRaises(PermissionError):
            self.ledger.verify_unused()

    def test_replacement_or_missing(self):
        self.path.rename(self.path.with_suffix(".old"))
        with self.assertRaises(FileNotFoundError):
            self.ledger.verify_unused()
        self.path.write_bytes(self.path.with_suffix(".old").read_bytes())
        with self.assertRaises(PermissionError):
            self.ledger.verify_unused()

    def test_interrupted_claim(self):
        with patch.object(pc, "APPROVED_BINDING", self.binding), patch.object(
                pc.SpendingLedger, "reserve", side_effect=OSError):
            with self.assertRaises(OSError):
                self.ledger.reserve(pc.PILOT, self.binding, pc.PLAN)
        with self.assertRaises(PermissionError):
            self.ledger.verify_unused()

    def test_unapproved_stops_before_sts(self):
        with patch.object(bt, "_require_release"), patch.object(bt, "_execute") as execute:
            with self.assertRaises(PermissionError):
                bt.invoke(pc.PLAN, self.ledger, None, pc.PILOT, None, {}, session=None,
                          operator=None, trust=None, approved_binding=self.binding, retrieval_nano=0)
            execute.assert_not_called()

    def test_altered_seal(self):
        (pc.ROOT / "receipts" / "genesis.json").write_text("{}")
        with self.assertRaises(PermissionError):
            self.ledger.verify_unused()

