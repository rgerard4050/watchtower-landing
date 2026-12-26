"""Offline Converse rehearsal. No SDK, CLI, credentials or live transport."""
import json
import sqlite3
from contextlib import closing
from pathlib import Path
from time import monotonic_ns

from aws_offline import ACCOUNT, REGION, MODEL, EXPERIMENT_CAP_NANO, NovaPlan, experiment_maximum
from classification_review import digest, pack, required, unique
from credential_validation import APPROVED_ROLE, validate_identity, validate_operator_identity, validate_operator_trust

SCOPE = pack([1, ACCOUNT, REGION, MODEL, EXPERIMENT_CAP_NANO, "offline"])
SCHEMA = """
CREATE TABLE scope(config TEXT PRIMARY KEY, prior INTEGER NOT NULL CHECK(prior>=0)) STRICT;
CREATE TABLE holds(batch TEXT PRIMARY KEY, binding TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>0),
                   created TEXT DEFAULT CURRENT_TIMESTAMP) STRICT;
CREATE TABLE outcomes(batch TEXT PRIMARY KEY REFERENCES holds(batch), status TEXT NOT NULL,
                      attempts INTEGER NOT NULL, estimate INTEGER NOT NULL, elapsed_ms INTEGER NOT NULL,
                      recorded TEXT DEFAULT CURRENT_TIMESTAMP) STRICT;
"""


class SpendingLedger:
    """One local file per experiment. Never implicitly create or refund a hold."""

    def __init__(self, path):
        path = Path(path).absolute()
        if not path.name.endswith(".spend.sqlite") or path.is_symlink():
            raise ValueError("dedicated spending file required")
        self.path = path

    @classmethod
    def initialize(cls, path, *, prior_nano):
        ledger = cls(path)
        if type(prior_nano) is not int or not 0 <= prior_nano <= EXPERIMENT_CAP_NANO:
            raise ValueError("known prior commitments required")
        ledger.path.touch(mode=0o600, exist_ok=False)
        with closing(ledger._open()) as db, db:
            db.executescript("BEGIN IMMEDIATE;" + SCHEMA)
            db.execute("INSERT INTO scope VALUES(?,?)", (SCOPE, prior_nano))
            for table in ("scope", "holds", "outcomes"):
                for op in ("UPDATE", "DELETE"):
                    db.execute(f"""CREATE TRIGGER freeze_{table}_{op} BEFORE {op} ON {table}
                                   BEGIN SELECT RAISE(ABORT,'immutable'); END""")
        return ledger

    def _open(self):
        if self.path.is_symlink() or self.path.stat().st_nlink != 1:
            raise ValueError("unsafe spending path")
        db = sqlite3.connect(self.path.as_uri() + "?mode=rw", uri=True, timeout=5)
        db.execute("PRAGMA foreign_keys=ON")
        db.execute("PRAGMA synchronous=FULL")
        return db

    @staticmethod
    def _totals(db):
        rows = db.execute("SELECT config,prior FROM scope").fetchall()
        if len(rows) != 1 or rows[0][0] != SCOPE:
            raise ValueError("ledger scope mismatch")
        held, pending, estimate = db.execute("""
            SELECT coalesce(sum(amount),0),count(*)-count(status),coalesce(sum(estimate),0)
            FROM holds LEFT JOIN outcomes USING(batch)""").fetchone()
        total = rows[0][1] + held
        return dict(committed_nano=total, remaining_nano=EXPERIMENT_CAP_NANO-total,
                    pending=pending, known_estimate_nano=estimate)

    def totals(self):
        with closing(self._open()) as db:
            db.execute("BEGIN")
            return self._totals(db)

    def reserve(self, batch, binding, plan):
        required(batch)
        with closing(self._open()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            totals = self._totals(db)
            if totals["pending"]:
                raise PermissionError("unresolved dispatch")
            experiment_maximum([plan], totals["committed_nano"])
            db.execute("INSERT INTO holds(batch,binding,amount) VALUES(?,?,?)",
                       (digest(batch), binding, plan.maximum()))

    def _finish(self, batch, status, attempts, estimate, elapsed):
        with closing(self._open()) as db, db:
            db.execute("INSERT INTO outcomes(batch,status,attempts,estimate,elapsed_ms) VALUES(?,?,?,?,?)",
                       (digest(batch), status, attempts, estimate, elapsed))


class CapturedConverse:
    """Only accept serialized local responses bound to the exact planned request."""
    def __init__(self, request, responses):
        self.request_hash = digest(pack(request))
        self.responses = iter(responses)

    def converse(self, **request):
        if digest(pack(request)) != self.request_hash:
            raise ValueError("request changed")
        return json.loads(next(self.responses), object_pairs_hook=unique)


def rehearse(plan, spending, review, batch, snapshot, sources, transport, *,
             operator, classifier, trust, approved_binding, retrieval_nano):
    """Use trusted identity evidence for rehearsal only. Never authorize live calls."""
    if type(transport) is not CapturedConverse or type(plan) is not NovaPlan:
        raise PermissionError("offline captures only")
    validate_operator_identity(operator, plan.region, True)
    validate_operator_trust(trust)
    validate_identity(classifier, plan.region, APPROVED_ROLE, True)
    if type(retrieval_nano) is not int or retrieval_nano != 0:
        raise ValueError("only local inputs with zero incremental retrieval cost")
    prepared = plan.prepare(sources, review.labels)
    if prepared["binding"] != approved_binding or next(review.events(batch), None) is not None:
        raise PermissionError("unapproved plan or existing review")
    if digest(pack(prepared["request"])) != transport.request_hash:
        raise ValueError("wrong capture")
    return _dispatch(plan, spending, review, batch, snapshot, sources, transport, prepared)


def _dispatch(plan, spending, review, batch, snapshot, sources, transport, prepared):
    """Shared reservation, response validation and quarantine for both paths."""
    spending.reserve(batch, prepared["binding"], plan)
    start = monotonic_ns()
    estimate = 0
    for attempt in range(1, plan.retries + 2):
        before = monotonic_ns()
        response = transport.converse(**prepared["request"])
        latency = (monotonic_ns() - before) // 1_000_000
        if response["stopReason"] != "end_turn":
            raise ValueError("incomplete response")
        message = response["output"]["message"]
        block, = message["content"]
        if message["role"] != "assistant" or set(block) != {"text"}:
            raise ValueError("unexpected response content")
        usage = response["usage"]
        inp, out = usage["inputTokens"], usage["outputTokens"]
        if (type(inp) is not int or type(out) is not int or min(inp, out) < 1
                or usage["totalTokens"] != inp + out):
            raise ValueError("invalid usage")
        status = plan.replay(prepared, review, batch, snapshot, sources, block["text"],
                             dict(input_tokens=inp, output_tokens=out,
                                  retrieval_nano=0, latency_ms=latency))
        estimate += inp * plan.input_nano + out * plan.output_nano
        if status != "retry":
            spending._finish(batch, status, attempt, estimate, (monotonic_ns()-start)//1_000_000)
            return status
    raise ValueError("retry limit exhausted")

