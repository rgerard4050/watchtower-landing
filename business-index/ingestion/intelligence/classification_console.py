"""Authenticated console helpers. No canonical write connection or ingestion endpoint."""
import json
from contextlib import closing, contextmanager

from audit import get_private_dir
from classification_review import Review, required


@contextmanager
def ledger():
    folder = get_private_dir().resolve()
    db = folder / "classification.review.sqlite"
    config = folder / "classification-labels.json"
    canonical = folder / "evidence.sqlite"
    if not db.is_file():
        yield None, canonical
        return
    if any(p.is_symlink() or not p.is_file() for p in (db, config, canonical)):
        raise ValueError("Invalid private configuration")
    labels = json.loads(config.read_text(encoding="utf-8-sig"))
    if type(labels) is not list:
        raise ValueError("Invalid taxonomy")
    r = Review(labels, db)
    with closing(r.db):
        yield r, canonical


def act(request):
    if set(request) != {"batch", "item", "action"}:
        raise ValueError("Invalid fields")
    batch, key, action = (required(request[k]) for k in ("batch", "item", "action"))
    with ledger() as (r, path):
        if not r:
            raise ValueError("No classification ledger")
        if action == "undo":
            r.undo(batch, key, "local-operator")
        else:
            r.decide(batch, key, "local-operator", action, path)
    return {"saved": True}


def page(view, number, size=10):
    if view not in ("pending", "abstain", "quarantine", "history") or number < 1:
        raise ValueError("Invalid filter")
    with ledger() as (r, path):
        if not r:
            return {"configured": False}
        with r.db:
            r.db.execute("BEGIN")
            batches = r.db.execute("SELECT batch FROM journal GROUP BY batch ORDER BY max(seq) DESC")
            rows = []
            tokens = known = 0
            missing = False
            for batch, in batches:
                events = list(r.events(batch, include_seq=True))
                done = {e["item"] for e in events if e["kind"] == "decision"}
                undone = {e["item"] for e in events if e["kind"] == "undo"}
                for e in reversed(events):
                    kind, key = e["kind"], e["item"]
                    row = dict(batch=batch, item=key, at=e["at"], seq=e["seq"])
                    if kind == "attempt":
                        usage = e["usage"]
                        tokens += usage["input_tokens"] + usage["output_tokens"]
                        for cost in ("inference_nano", "retrieval_nano"):
                            missing |= usage[cost] is None
                            known += usage[cost] or 0
                        if view == "quarantine" and e["status"] != "valid":
                            rows.append(dict(row, status=e["status"], reason=e["reason"],
                                             digest=e["response_sha256"]))
                    elif view == "history" and kind in ("decision", "undo"):
                        rows.append(dict(row, status=e.get("decision", kind), reviewer=e["reviewer"],
                                         undo=kind == "decision" and key not in undone))
                    elif (kind == "proposal" and key not in done and e["state"] != "match"
                          and view == ("abstain" if e["abstain"] else "pending")):
                        rows.append(dict(row, proposal=e))
            rows.sort(key=lambda row: row["seq"], reverse=True)
            start = (number - 1) * size
            selected = rows[start:start+size]
            for row in selected:
                if "proposal" not in row:
                    continue
                proposal = row["proposal"]
                try:
                    state = r._state(path, [row["item"]])[row["item"]]
                    row["current"] = state["original"]
                    row["stale"] = (proposal.get("taxonomy") != r.taxonomy or
                                    any(proposal.get(k) != v for k, v in state.items()))
                except ValueError:
                    row.update(current=None, stale=True)
            return dict(configured=True, rows=selected, count=len(rows), tokens=tokens,
                        known=str(known), missing=missing, more=start+size < len(rows))
