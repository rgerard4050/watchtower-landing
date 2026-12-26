"""Read-only label inventory and disposable console verification. No operational setup."""
from collections import Counter, defaultdict
from contextlib import closing
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import tempfile
import threading
import unicodedata
from unittest.mock import patch

import audit
from classification_review import Review, digest, pack

ROOT = Path(__file__).resolve().parent
OUTPUT = ROOT.parent / "private" / "review-proposals" / "taxonomy-v1"


def inventory():
    with closing(audit.connect(readonly=True)) as c:
        c.execute("PRAGMA query_only=ON")
        c.execute("BEGIN")
        # Read only industry strings, with the same precedence as audit.effective.
        originals = dict(c.execute("SELECT id,json_extract(data,'$.industry') FROM originals"))
        current = originals.copy()
        for key, encoded in c.execute("""SELECT id,value FROM facts WHERE field='industry'
                AND kind IN ('accepted','correction','undo')
                ORDER BY CASE WHEN kind='accepted' THEN 0 ELSE 1 END,seq"""):
            if key in current:
                current[key] = json.loads(encoded)
    counts = Counter(current.values())
    if not counts or any(type(x) is not str or not x.strip() or x != x.strip()
                         or any(unicodedata.category(ch).startswith("C") for ch in x) for x in counts):
        raise ValueError("invalid industry label")
    labels = sorted(counts)
    normalized, loose = defaultdict(list), defaultdict(list)
    rows = []
    for label in labels:
        key = " ".join(unicodedata.normalize("NFKC", label).casefold().split())
        normalized[key].append(label)
        loose[re.sub(r"[\W_]+", "", key.replace("&", "and"))].append(label)
        hits = [name for name, (rule, _) in audit.RULES.items()
                if name != "universal" and re.search(rule, label, re.I)]
        rows.append(dict(label=label, count=counts[label], selected=audit.template(label),
                         matches=hits, ambiguous=len(hits)>1))
    if any(r["selected"] not in audit.RULES for r in rows):
        raise ValueError("unrecognized template")
    result = dict(version=1, status="proposed", sha256=digest(pack(labels)), records=sum(counts.values()),
                  distinct=len(labels), original_count=len(set(originals.values())),
                  retired=sorted(set(originals.values())-set(labels)), added=sorted(set(labels)-set(originals.values())),
                  normalized_duplicates=[v for v in normalized.values() if len(v)>1],
                  punctuation_candidates=[v for v in loose.values() if len(v)>1],
                  ambiguous=sum(r["ambiguous"] for r in rows),
                  ambiguous_records=sum(r["count"] for r in rows if r["ambiguous"]),
                  universal=sum(r["selected"]=="universal" for r in rows),
                  singletons=sum(n==1 for n in counts.values()), mappings=rows)
    return labels, result


def verify(labels, fingerprint):
    import dashboard
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        evidence = folder/"evidence.sqlite"
        with closing(audit.connect(folder)) as c, c:
            c.execute("INSERT INTO originals VALUES('a','s','fixture',?,'now')",
                      (json.dumps({"industry": labels[0]}),))
        before = evidence.read_bytes()
        (folder/"classification-labels.json").write_text(pack(labels), encoding="utf8")
        (folder/"operator.key").write_text("fixture-key", encoding="ascii")
        path = folder/"classification.review.sqlite"
        review = Review(labels, path)
        with closing(review.db):
            assert review.taxonomy == fingerprint
            assert review.db.execute("PRAGMA user_version").fetchone() == (1,)
            quote = "<b>fixture</b>"
            sources = {"a": dict(text=quote, sha256=digest(quote), url="https://example.org/")}
            raw = pack([dict(id="a", proposed_label=labels[1], abstain=False, confidence=91,
                            start=0, end=len(quote), quote=quote)])
            usage = dict(input_tokens=0, output_tokens=0, latency_ms=0, inference_nano=0, retrieval_nano=0)
            assert review.ingest("fixture", evidence, sources, raw, usage) == "valid"
        with patch.dict(os.environ, SENTINEL_PRIVATE_DIR=tmp, SENTINEL_TEST_MODE="1"), \
                dashboard.ThreadingHTTPServer(("127.0.0.1", 0), dashboard.Console) as server:
            host = "127.0.0.1:" + str(server.server_port)
            with patch.object(dashboard, "HOST", host):
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                try:
                    subprocess.run(["node", "test-classification.cjs", host], cwd=ROOT, check=True, timeout=55)
                finally:
                    server.shutdown()
                    thread.join()
        reopened = Review(labels, path)
        with closing(reopened.db):
            m = reopened.metrics("fixture", path=evidence)
            assert (m["historical_accepted"], m["undone"], m["effective"]) == (1,1,0)
            assert reopened.db.execute("PRAGMA integrity_check").fetchone()==("ok",)
        assert before == evidence.read_bytes()
    assert not folder.exists()
    print("PASS ledger v1, Chromium approve/undo, reopen, integrity, fixture hash and cleanup")


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("run with assertions enabled")
    labels, result = inventory()
    print({k:v for k,v in result.items() if k != "mappings"})
    print("overlaps", [(r["label"],r["matches"]) for r in result["mappings"] if r["ambiguous"]][:4])
    verify(labels, result["sha256"])
    OUTPUT.mkdir(parents=True, exist_ok=True)
    for file, data in (("labels.json", labels), ("validation.json", result)):
        destination = OUTPUT/file
        if destination.exists():
            if json.loads(destination.read_bytes()) != data:
                raise ValueError("existing proposal differs; preserve it and review version")
        else:
            with destination.open("x", encoding="utf8") as f:
                json.dump(data, f, indent=2, ensure_ascii=False)
