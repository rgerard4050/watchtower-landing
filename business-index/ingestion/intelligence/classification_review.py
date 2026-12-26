"""Offline classification review. Caller supplies captured evidence and responses.
No crawler, model call, publication or write-back. One initial response and
one optional replacement per batch. Monetary fields are integer USD nanodollars.
"""
import hashlib
import unicodedata
import re
import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit


def digest(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def pack(value):
    return json.dumps(value, sort_keys=True, allow_nan=False, separators=(",", ":"))


def required(value):
    if type(value) is not str or not value.strip():
        raise ValueError("nonblank string required")
    return value


def unique(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("duplicate JSON key")
    return obj


def validate(raw, sources, labels):
    """Exact JSON array, one object per requested id. Offsets are zero-based
    Unicode code points, end exclusive, in the exact captured text."""
    rows = json.loads(required(raw), object_pairs_hook=unique)
    if type(rows) is not list or len(rows) != len(sources) or not rows:
        raise ValueError("wrong batch size")
    result = {}
    for row in rows:
        if type(row) is not dict or set(row) != {
            "id", "proposed_label", "confidence", "abstain", "quote", "start", "end"
        }:
            raise ValueError("wrong fields")
        key = required(row["id"])
        if key not in sources or key in result:
            raise ValueError("unknown or repeated id")
        score = row["confidence"]
        if type(score) is not int or not 0 <= score <= 100 or type(row["abstain"]) is not bool:
            raise ValueError("invalid confidence or abstention")
        label, quote, start, end = (row[k] for k in ("proposed_label", "quote", "start", "end"))
        if row["abstain"]:
            if (label, score, quote, start, end) != (None, 0, "", None, None):
                raise ValueError("abstention cannot make a claim")
        else:
            text = sources[key]["text"]
            if required(label) not in labels or len(required(quote)) > 512:
                raise ValueError("invalid label or quote")
            if any(unicodedata.category(ch) in {"Cc", "Cs", "Cf"} for ch in quote):
                raise ValueError("control character in quote")
            if (type(start) is not int or type(end) is not int
                    or not 0 <= start < end <= len(text) or text[start:end] != quote):
                raise ValueError("quote span mismatch")
        result[key] = row
    return result


def snapshot(path, keys):
    return {key: value for key, (value, _) in _canonical(path, keys).items()}


def _canonical(path, keys):
    """Read only requested industries, following audit.effective ordering."""
    db = sqlite3.connect(Path(path).resolve(strict=True).as_uri() + "?mode=ro", uri=True)
    try:
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")
        db.row_factory = sqlite3.Row
        out = {}
        for key in keys:
            row = db.execute("SELECT * FROM originals WHERE id=?", (key,)).fetchone()
            if not row:
                raise ValueError("unknown original")
            value = json.loads(row["data"]).get("industry")
            history = [tuple(row)]
            for fact in db.execute("""
                SELECT * FROM facts WHERE id=? AND field='industry'
                AND kind IN ('accepted','correction','undo')
                ORDER BY CASE WHEN kind='accepted' THEN 0 ELSE 1 END,seq
            """, (key,)):
                history.append(tuple(fact))
                value = json.loads(fact["value"])
            out[key] = value, digest(pack(history))
        return out
    finally:
        db.close()


class Review:
    """One independent review ledger. Reopen with the same taxonomy."""
    def __init__(self, labels, ledger=None):
        if isinstance(labels, str):
            raise ValueError("expected label collection")
        self.labels = frozenset(required(x) for x in labels)
        if not self.labels:
            raise ValueError("empty taxonomy")
        self.taxonomy = digest(pack(sorted(self.labels)))
        target = ":memory:"
        existing = False
        if ledger is not None:
            target = Path(ledger).resolve()
            if not target.name.endswith(".review.sqlite"):
                raise ValueError("dedicated .review.sqlite file required")
            if target.exists():
                existing = True
                check = sqlite3.connect(target.as_uri() + "?mode=ro", uri=True)
                try:
                    if check.execute("PRAGMA application_id").fetchone()[0] != 13579024:
                        raise ValueError("not a review ledger")
                    check.execute("PRAGMA query_only=ON")
                    tables = set(x[0] for x in check.execute("SELECT name FROM sqlite_master WHERE type='table'"))
                    if not {"journal", "taxonomy"} <= tables or check.execute("PRAGMA user_version").fetchone()[0] != 1:
                        raise ValueError("incompatible legacy ledger: use a new file")
                    columns = [row[1] for row in check.execute("PRAGMA table_info(journal)")]
                    if columns != ["seq", "batch", "kind", "item", "at", "payload"]:
                        raise ValueError("incompatible journal schema")
                    if [r[1] for r in check.execute("PRAGMA table_info(taxonomy)")] != ["singleton", "labels_sha256"]:
                        raise ValueError("incompatible taxonomy schema")
                    if check.execute("SELECT singleton,labels_sha256 FROM taxonomy").fetchall() != [(1, self.taxonomy)]:
                        raise ValueError("taxonomy mismatch")
                finally:
                    check.close()
            else:
                target.touch(mode=0o600, exist_ok=False)
        self.db = sqlite3.connect(target)
        self.db.execute("PRAGMA recursive_triggers=ON")
        if existing:
            guards = {x[0] for x in self.db.execute("SELECT name FROM sqlite_master WHERE type='trigger'")}
            if not {"no_edit", "no_remove", "no_replace", "taxonomy_edit", "taxonomy_delete",
                    "taxonomy_replace"} <= guards:
                self.db.close()
                raise ValueError("missing append-only guards")
            return
        self.db.executescript("""
            BEGIN IMMEDIATE;
            PRAGMA application_id=13579024;
            PRAGMA user_version=1;
            CREATE TABLE IF NOT EXISTS taxonomy(singleton INTEGER PRIMARY KEY CHECK(singleton=1),
              labels_sha256 TEXT NOT NULL);
            CREATE TRIGGER IF NOT EXISTS taxonomy_edit BEFORE UPDATE ON taxonomy
              BEGIN SELECT RAISE(ABORT,'fixed taxonomy'); END;
            CREATE TRIGGER IF NOT EXISTS taxonomy_delete BEFORE DELETE ON taxonomy
              BEGIN SELECT RAISE(ABORT,'fixed taxonomy'); END;
            CREATE TRIGGER IF NOT EXISTS taxonomy_replace BEFORE INSERT ON taxonomy
              WHEN EXISTS(SELECT 1 FROM taxonomy)
              BEGIN SELECT RAISE(ABORT,'fixed taxonomy'); END;
            CREATE TABLE IF NOT EXISTS journal(
              seq INTEGER PRIMARY KEY, batch TEXT NOT NULL, kind TEXT NOT NULL,
              item TEXT NOT NULL, at TEXT NOT NULL, payload TEXT NOT NULL,
              UNIQUE(batch,kind,item));
            CREATE INDEX IF NOT EXISTS item_history ON journal(item,kind,seq);
            CREATE TRIGGER IF NOT EXISTS no_replace BEFORE INSERT ON journal
              WHEN EXISTS (SELECT 1 FROM journal WHERE seq=NEW.seq)
                OR EXISTS (SELECT 1 FROM journal WHERE batch=NEW.batch
                           AND kind=NEW.kind AND item=NEW.item)
              BEGIN SELECT RAISE(ABORT,'append only'); END;
            CREATE TRIGGER IF NOT EXISTS no_edit BEFORE UPDATE ON journal
              BEGIN SELECT RAISE(ABORT,'append only'); END;
            CREATE TRIGGER IF NOT EXISTS no_remove BEFORE DELETE ON journal
              BEGIN SELECT RAISE(ABORT,'append only'); END;
        """)

        with self.db:
            self.db.execute("INSERT INTO taxonomy VALUES(1,?)", (self.taxonomy,))

    def _append(self, batch, kind, item, payload, decision_guard=None):
        if {"kind", "item", "at", "batch", "seq"}.intersection(payload):
            raise ValueError("reserved event field")
        values = (batch, kind, item, datetime.now(timezone.utc).isoformat(), pack(payload))
        if decision_guard is not None:
            # BEGIN IMMEDIATE serializes the ledger, not the separate canonical file.
            path, expected = decision_guard
            if self._state(path, [item])[item] != expected:
                raise ValueError("stale proposal")
        self.db.execute("INSERT INTO journal(batch,kind,item,at,payload) VALUES(?,?,?,?,?)",
                        values)
        # The insert advanced the ledger revision. Only compare canonical history now.
        if decision_guard is not None and _canonical(path, [item])[item][1] != expected["canonical"]:
            raise ValueError("stale proposal")

    def events(self, batch, *, include_seq=False):
        for seq, kind, item, at, data in self.db.execute(
                "SELECT seq,kind,item,at,payload FROM journal WHERE batch=? ORDER BY seq", (batch,)):
            payload = json.loads(data, object_pairs_hook=unique)
            if type(payload) is not dict or {"kind","item","at","batch","seq"}.intersection(payload):
                raise ValueError("corrupt event metadata")
            if include_seq:
                payload["seq"] = seq
            yield dict(kind=kind, item=item, at=at, **payload)

    def _history(self, key):
        """Return the last mutation sequence and approvals still in force."""
        revision = 0
        active = {}
        for revision, batch, kind, payload in self.db.execute("""
                SELECT seq,batch,kind,payload FROM journal
                WHERE item=? AND kind IN ('decision','undo') ORDER BY seq""", (key,)):
            event = json.loads(payload)
            if kind == "undo":
                active.pop(batch, None)
            elif event["decision"] == "approve" and event.get("canonical") and event.get("label"):
                active[batch] = event
        return revision, active

    def _state(self, path, keys):
        result = {}
        for key, (value, canonical) in _canonical(path, keys).items():
            revision, active = self._history(key)
            if active:
                last = active[next(reversed(active))]
                if last.get("canonical") == canonical:
                    value = last["label"]
            result[key] = dict(original=value, canonical=canonical, revision=revision)
        return result

    def ingest(self, batch, path, sources, raw, usage, *, retry_limit=1, plan_binding=None):
        """sources maps ids to trusted capture metadata: url, text, sha256.
        Usage is incremental per attempt. Unknown costs must be None, not zero.
        A failed gate quarantines the entire attempt. No automatic network retry."""
        required(batch)
        if type(retry_limit) is not int or retry_limit not in (0, 1):
            raise ValueError("invalid retry limit")
        if not sources or type(raw) is not str or set(usage) != {
            "input_tokens", "output_tokens", "latency_ms", "inference_nano", "retrieval_nano"
        }:
            raise ValueError("invalid batch metadata")
        for k, v in usage.items():
            if v is None and k.endswith("_nano"):
                continue
            if type(v) is not int or v < 0:
                raise ValueError("invalid usage")
        meta = {}
        for key, source in sources.items():
            required(key)
            url = urlsplit(required(source["url"]))
            if (url.scheme != "https" or not url.hostname or url.username is not None
                    or url.port == 0 or re.search(r"[\s#\\\x00-\x1f\x7f]", source["url"])
                    or source.get("source_id", key) != key):
                raise ValueError("invalid source URL")
            if digest(required(source["text"])) != source["sha256"]:
                raise ValueError("source hash mismatch")
            meta[key] = dict(url=source["url"], sha256=source["sha256"])
            if "captured_at" in source:
                stamp = datetime.fromisoformat(required(source["captured_at"]))
                if stamp.tzinfo is None:
                    raise ValueError("capture timestamp needs timezone")
                meta[key]["captured_at"] = stamp.isoformat()
        taxonomy = self.taxonomy
        response = digest(raw)
        request = digest(pack([meta, taxonomy, response, usage, retry_limit, plan_binding]))
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            prior = [e for e in self.events(batch) if e["kind"] == "attempt"]
            for event in prior:
                if event.get("request") == request:
                    return event["status"]
                if event["response_sha256"] == response:
                    raise ValueError("changed replay metadata")
            current = self._state(path, sorted(meta))
            fingerprint = digest(pack([current, meta, taxonomy, retry_limit, plan_binding]))
            if prior and (len(prior) >= 2 or prior[-1]["status"] != "retry"
                          or prior[-1]["fingerprint"] != fingerprint):
                raise ValueError("closed batch or changed evidence")
            attempt = dict(request=request, plan_binding=plan_binding, usage=usage, retry_count=len(prior), fingerprint=fingerprint,
                           response_sha256=response, sources=meta)
            try:
                rows = validate(raw, sources, self.labels)
            except (ValueError, RecursionError) as error:
                status = "quarantine" if prior or not retry_limit else "retry"
                self._append(batch, "attempt", str(len(prior)),
                             dict(attempt, status=status, reason=str(error)[:180]))
                return status
            self._append(batch, "attempt", str(len(prior)), dict(attempt, status="valid"))
            for key in sorted(rows):
                row = rows[key]
                state = ("abstain" if row["abstain"] else
                         "match" if row["proposed_label"] == current[key]["original"] else "diff")
                self._append(batch, "proposal", key, dict(row, taxonomy=taxonomy, **current[key],
                             state=state, **meta[key]))
            return "valid"

    def pending(self, batch):
        events = list(self.events(batch))
        done = {e["item"] for e in events if e["kind"] == "decision"}
        return [e for e in events if e["kind"] == "proposal"
                and e["state"] != "match" and e["item"] not in done]

    def decide(self, batch, key, reviewer, decision, path):
        """Record review only. Even an approval does not promote a fact."""
        required(reviewer)
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            events = [e for e in self.events(batch) if e["item"] == key]
            proposal = next((e for e in events if e["kind"] == "proposal"), None)
            previous = next((e for e in events if e["kind"] == "decision"), None)
            if previous:
                if previous["reviewer"] == reviewer and previous["decision"] == decision:
                    return
                raise ValueError("conflicting decision")
            if not proposal or proposal["state"] == "match":
                raise ValueError("missing or matching proposal")
            if decision not in ("approve", "reject", "defer") or (
                    proposal["abstain"] and decision == "approve"):
                raise ValueError("invalid decision")
            state = self._state(path, [key])[key]
            if (proposal.get("taxonomy") != self.taxonomy
                    or any(proposal.get(k) != v for k, v in state.items())):
                raise ValueError("stale proposal")
            self._append(batch, "decision", key, dict(reviewer=reviewer, decision=decision,
                         label=proposal["proposed_label"], canonical=state["canonical"]), (path, state))

    def undo(self, batch, key, reviewer):
        """Cancel a decision once. A new batch is required for re-review."""
        required(reviewer)
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            events = {e["kind"]: e for e in self.events(batch) if e["item"] == key}
            if "undo" in events and events["undo"]["reviewer"] == reviewer:
                return
            if "decision" not in events or "undo" in events:
                raise ValueError("missing or undone decision")
            self._append(batch, "undo", key, dict(reviewer=reviewer))

    def metrics(self, batch, references=None, *, path=None):
        """Optional canonical path checks whether ledger winners still apply."""
        if self.db.in_transaction:
            return self._metrics(batch, references, path)
        with self.db:
            self.db.execute("BEGIN")
            return self._metrics(batch, references, path)

    def _metrics(self, batch, references, path):
        refs = references or {}
        events = list(self.events(batch))
        attempts = [e for e in events if e["kind"] == "attempt"]
        rows = [e for e in events if e["kind"] == "proposal"]
        if not set(refs) <= {r["item"] for r in rows} or not set(refs.values()) <= self.labels:
            raise ValueError("invalid reference labels")
        scored = [r for r in rows if not r["abstain"] and r["item"] in refs]
        correct = sum(r["proposed_label"] == refs[r["item"]] for r in scored)
        totals = {}
        for key in ("input_tokens", "output_tokens", "latency_ms", "inference_nano", "retrieval_nano"):
            values = [a["usage"][key] for a in attempts]
            totals[key] = None if None in values else sum(values)
        for name in ("inference", "retrieval"):
            amounts = [a["usage"][name + "_nano"] for a in attempts]
            totals["known_" + name + "_nano"] = sum(x for x in amounts if x is not None)
            totals["has_missing_" + name + "_cost"] = None in amounts
        totals["known_total_nano"] = totals["known_inference_nano"] + totals["known_retrieval_nano"]
        costs = [totals.get(k) for k in ("inference_nano", "retrieval_nano")]
        abstained = sum(r["abstain"] for r in rows)
        decisions = {e["item"]: e["decision"] for e in events if e["kind"] == "decision"}
        undone = {e["item"] for e in events if e["kind"] == "undo"}
        live = {k: v for k, v in decisions.items() if k not in undone}
        approved = [k for k in live if live[k] == "approve"]
        pending = self.pending(batch)
        keys = approved + [r["item"] for r in pending]
        current = self._state(path, keys) if path is not None and keys else {}
        effective = 0
        for key in approved:
            _, active = self._history(key)
            if active and next(reversed(active)) == batch:
                if path is None or current[key]["canonical"] == active[batch].get("canonical"):
                    effective += 1
        stale = 0
        for row in pending:
            key = row["item"]
            expected = current[key] if path is not None else dict(revision=self._history(key)[0])
            if (row.get("taxonomy") != self.taxonomy
                    or any(row.get(k) != v for k, v in expected.items())):
                stale += 1
        return dict(totals, invalid_attempts=sum(a["status"] != "valid" for a in attempts),
                    quarantined=sum(a["status"] == "quarantine" for a in attempts),
                    decisions=len(decisions), undone=len(undone),
                    historical_accepted=list(decisions.values()).count("approve"),
                    historical_rejected=list(decisions.values()).count("reject"),
                    accepted=len(approved), rejected=list(live.values()).count("reject"),
                    deferred=list(live.values()).count("defer"), effective=effective,
                    pending=len(pending), stale=stale, attempts=len(attempts),
                    matches=sum(r["state"] == "match" for r in rows),
                    total_nano=None if None in costs else sum(costs),
                    retries=max(0, len(attempts)-1), records=len(rows), abstentions=abstained,
                    abstention_rate=abstained/len(rows) if rows else None,
                    correct=correct, classified_reviewed=len(scored), reviewed=len(refs),
                    precision=correct/len(scored) if scored else None,
                    agreement=correct/len(refs) if refs else None)
