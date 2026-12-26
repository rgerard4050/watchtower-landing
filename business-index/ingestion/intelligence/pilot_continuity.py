"""One-shot Sentinel BI pilot. Local continuity controls only, no AWS access."""
import os
import json
import hashlib
from pathlib import Path

from aws_offline import ACCOUNT, REGION, MODEL, EXPERIMENT_CAP_NANO, NovaPlan
from bedrock_control import SpendingLedger
from classification_review import pack

ROOT = Path(r"C:\Users\rdg83\AppData\Local\SentinelBI\Pilot01")
PILOT = "sentinel-bi-ohio-nova-lite-01"
# AWS Ohio on-demand, not batch. Revalidate both prices before any release.
PLAN = NovaPlan(ACCOUNT, REGION, enabled=True, input_nano=60, output_nano=240,
                retries=0, budget_nano=10_000_000)
APPROVED_BINDING = None
APPROVED_SEAL = "7ac5bae718d257fd43328e88a05ccc933aad13b95fd9f5b8c86623dd63598558"


def _hash(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _safe(path):
    if path.is_symlink() or path.is_junction() or path.resolve(strict=True) != path:
        raise PermissionError("redirected pilot path")
    if not path.is_dir() and (not path.is_file() or path.stat().st_nlink != 1):
        raise PermissionError("unsafe pilot file")


def _once(path, record):
    with path.open("xb") as f:
        f.write(pack(record).encode())
        f.flush()
        os.fsync(f.fileno())


class PilotLedger(SpendingLedger):
    def __init__(self, path):
        super().__init__(path)
        if self.path != ROOT / "ledger" / "nova.spend.sqlite":
            raise PermissionError("pilot ledger path mismatch")

    @classmethod
    def initialize(cls, *args, **kwargs):
        raise PermissionError("no runtime initialization")

    def _manifest(self):
        for path in (ROOT, ROOT / "ledger", ROOT / "receipts", self.path):
            _safe(path)
        stat = self.path.stat()
        return dict(pilot=PILOT, account=ACCOUNT, region=REGION, model=MODEL,
                    ceiling=EXPERIMENT_CAP_NANO, plan=PLAN.__dict__,
                    file_id=str(stat.st_ino), volume=str(stat.st_dev),
                    sha256=_hash(self.path))

    def verify_unused(self):
        current = self._manifest()
        seal = ROOT / "receipts" / "genesis.json"
        _safe(seal)
        if (not APPROVED_SEAL or _hash(seal) != APPROVED_SEAL
                or json.loads(seal.read_bytes()) != current
                or (seal.parent / "spent.json").exists()):
            raise PermissionError("pilot continuity check failed")
        if self.totals()["committed_nano"] != 0:
            raise PermissionError("pilot is no longer unused")

    def reserve(self, batch, binding, plan):
        self.verify_unused()
        if (batch != PILOT or not APPROVED_BINDING or binding != APPROVED_BINDING
                or type(plan) is not NovaPlan or plan != PLAN):
            raise PermissionError("pilot not approved or plan mismatch")
        # Durable exclusive claim before SQLite. A crash burns this authorization.
        _once(ROOT / "receipts" / "spent.json",
              dict(binding=binding, genesis=APPROVED_SEAL, maximum=plan.maximum()))
        super().reserve(batch, binding, plan)

    def _finish(self, batch, status, attempts, estimate, elapsed):
        super()._finish(batch, status, attempts, estimate, elapsed)
        _once(ROOT / "receipts" / "completed.json", self._manifest())


def provision():
    """One-time setup in a presecured directory. Never called by the runner."""
    _safe(ROOT)
    (ROOT / "receipts").mkdir()
    (ROOT / "ledger").mkdir()
    path = ROOT / "ledger" / "nova.spend.sqlite"
    SpendingLedger.initialize(path, prior_nano=0)
    seal = ROOT / "receipts" / "genesis.json"
    _once(seal, PilotLedger(path)._manifest())
    return _hash(seal)


def check_release(spending, batch, plan, binding):
    if type(spending) is not PilotLedger or batch != PILOT or plan != PLAN:
        raise PermissionError("only the pinned one-shot pilot is eligible")
    spending.verify_unused()
    if not APPROVED_BINDING or binding != APPROVED_BINDING:
        raise PermissionError("no approved request binding")

