"""Exercise the authenticated dashboard against a temporary backup of local evidence."""
from contextlib import closing
from pathlib import Path
import os
import sqlite3
import subprocess
import tempfile
import threading

import dashboard
import review
from audit import effective
from maintenance import resolve_pairs


def test_review():
    original = dashboard.PRIVATE
    old_host = dashboard.HOST
    with tempfile.TemporaryDirectory() as folder, dashboard.ThreadingHTTPServer(
        ('127.0.0.1', 0), dashboard.Console
    ) as server:
        try:
            dashboard.PRIVATE = Path(folder)
            dashboard.HOST = '127.0.0.1:' + str(server.server_port)
            with closing(sqlite3.connect((original/'evidence.sqlite').as_uri()+'?mode=ro',uri=True)) as src, \
                 closing(sqlite3.connect(Path(folder)/'evidence.sqlite')) as c:
                src.backup(c)
                c.row_factory = sqlite3.Row
                baseline = review.queue(c)
                before = [tuple(r) for r in c.execute('select * from identity_links order by a,b')]
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                try:
                    subprocess.run(['node','test-review.cjs'],check=True,cwd=dashboard.ROOT,timeout=160,
                                   env={**os.environ,'REVIEW_HOST':dashboard.HOST,'REVIEW_KEY':dashboard.token()})
                    # Exercise the fallback band using real candidates on the temporary copy.
                    with c:
                        c.execute('CREATE TEMP TABLE upper_pairs AS SELECT * FROM pairs WHERE score>0.7')
                        c.execute('DELETE FROM pairs WHERE score>0.7')
                    subprocess.run(['node','test-review.cjs'],check=True,cwd=dashboard.ROOT,timeout=90,
                                   env={**os.environ,'REVIEW_HOST':dashboard.HOST,'REVIEW_KEY':dashboard.token(),
                                        'TEST_BULK':'1'})
                    with c:
                        c.execute('INSERT INTO pairs SELECT * FROM upper_pairs')
                finally:
                    server.shutdown()
                    thread.join()
                assert review.queue(c)['review_pairs'] == baseline['review_pairs']
                assert before == [tuple(r) for r in c.execute('select * from identity_links order by a,b')]
                p = next(p for p in baseline['review_pairs'] if any(r[0:2]==(p['a'],p['b']) and r[-1] for r in before))
                with c:
                    review.apply(c,dict(p,action='separate',snapshot=review.snapshot(c,p['a'],p['b']),
                                        version=review.queue(c)['version']))
                with c:
                    resolve_pairs(c,effective(c))
                    assert not c.execute('select active from identity_links where a=? and b=?',(p['a'],p['b'])).fetchone()[0]
                print('PASS prior links restored and separation survives automatic reconciliation')
        finally:
            dashboard.PRIVATE=original
            dashboard.HOST=old_host

if __name__=='__main__':
    test_review()
