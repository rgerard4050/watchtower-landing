"""Only run against a disposable SQLite backup."""
from contextlib import closing
from pathlib import Path
import os
import sqlite3
import subprocess
import tempfile
import threading

import dashboard
import review
from auto_resolution import plan, classify
from unittest import mock


def test_pass():
    original,host = dashboard.PRIVATE,dashboard.HOST
    with tempfile.TemporaryDirectory() as folder, dashboard.ThreadingHTTPServer(
            ('127.0.0.1',0), dashboard.Console) as server:
        try:
            dashboard.PRIVATE=Path(folder)
            dashboard.HOST='127.0.0.1:'+str(server.server_port)
            with closing(sqlite3.connect((original/'evidence.sqlite').as_uri()+'?mode=ro',uri=True)) as src, \
                 closing(sqlite3.connect(Path(folder)/'evidence.sqlite')) as c:
                src.backup(c)
                c.row_factory=sqlite3.Row
                def originals():
                    return list(c.execute('SELECT * FROM originals ORDER BY id'))
                before=originals()
                assert len(before)==8340
                summary,items=plan(c)
                print('Current preview',summary['merge'],summary['separate'],summary['manual'])
                # Restore pre-review state only inside the disposable backup.
                if not items and summary['version']:
                    with c:
                        c.execute('ALTER TABLE match_reviews RENAME TO saved_history')
                    summary,items=plan(c)
                assert items
                pair=items[0]
                x,y=pair['snapshot']['records']
                assert not classify(.94999,x,y)
                if pair['action']=='merge':
                    assert classify(.95,x,y)[0]=='merge'
                    assert classify(.95,x,dict(y,name='The '+x['name'].upper()+', Corp.'))[0]=='merge'
                    assert classify(.95,x,dict(y,name=x['name']+' LLC, The'))[0]=='merge'
                    assert not classify(.95,x,dict(y,name=x['name']+' Outlet'))
                    left=dict(x,coordinates=[29.18,-82.1])
                    right=dict(y,address=None,coordinates=[29.18036,-82.1])
                    assert classify(.95,left,right)[0]=='merge'
                    assert not classify(.95,left,dict(right,coordinates=[29.180362,-82.1]))
                    assert not classify(.95,dict(left,suite='1'),dict(right,suite='2'))
                    assert not classify(.97,dict(x,suite='1'),dict(y,suite='2',phone='+13525551234',
                                        name='Other',website='https://different.invalid'))
                    assert not classify(1,x,dict(y,phone=None))
                    assert not classify(1,x,dict(y,suite='10'))
                    assert not classify(1,x,dict(y,website='https://different.invalid'))
                    assert classify(1,dict(x,suite='1'),dict(y,suite='2',phone='+13525551234',
                                    name='Other',website='https://different.invalid'))[0]=='separate'
                request=dict(action='auto_resolve',version=summary['version'],preview=summary['preview'])
                for bad in (request,dict(request,confirmed=True,preview='stale')):
                    try:
                        with c:
                            review.apply(c,bad)
                    except ValueError:
                        pass
                    else:
                        raise AssertionError('Unconfirmed or stale decision accepted')
                c.execute("insert into issues values(?, 'phone','conflicting evidence',90,'', '',null)",(pair['a'],))
                assert pair not in plan(c)[1]
                c.rollback()
                assert plan(c)[0]==summary
                pending=review.queue(c)['review_pairs']
                links=list(c.execute('select * from identity_links order by a,b'))
                thread=threading.Thread(target=server.serve_forever,daemon=True)
                thread.start()
                try:
                    subprocess.run(['node','test-auto.cjs'],check=True,cwd=dashboard.ROOT,timeout=100,
                                   env={**os.environ,'REVIEW_HOST':dashboard.HOST,'REVIEW_KEY':dashboard.token()})
                finally:
                    server.shutdown()
                    thread.join()
                assert not any(r['action']=='merge' for r in plan(c)[1])
                assert review.queue(c)['review_pairs']==pending
                assert list(c.execute('select * from identity_links order by a,b'))==links
                assert originals()==before
                print('PASS preview, confirmation, history, counts, Undo and original records')
        finally:
            dashboard.PRIVATE,dashboard.HOST=original,host


def test_apply_rolls_back_on_mid_action_exception():
    original = dashboard.PRIVATE
    with tempfile.TemporaryDirectory() as folder:
        with closing(sqlite3.connect((original/'evidence.sqlite').as_uri()+'?mode=ro',uri=True)) as src, \
             closing(sqlite3.connect(Path(folder)/'evidence.sqlite')) as c:
            src.backup(c)
            c.row_factory = sqlite3.Row
            pair = c.execute(
                "SELECT p.a,p.b FROM pairs p "
                "WHERE NOT EXISTS (SELECT 1 FROM identity_links l WHERE l.a=p.a AND l.b=p.b) LIMIT 1"
            ).fetchone()
            assert pair is not None, 'no unlinked pair available'
            version = c.execute('SELECT coalesce(max(seq),0) FROM match_reviews').fetchone()[0]
            a,b = pair['a'], pair['b']
            def partial_then_raise(c, active, request):
                c.execute("INSERT INTO identity_links VALUES(?,?,'operator merge',?,?,1)",
                          (a,b,'2026-01-01T00:00:00Z','2026-01-01T00:00:00Z'))
                raise RuntimeError('simulated mid-action failure')
            raised = False
            with mock.patch.object(review, 'record_action', partial_then_raise):
                try:
                    review.apply(c, dict(action='merge', a=a, b=b, version=version,
                                        confirmed=True, snapshot={}))
                except RuntimeError:
                    raised = True
            assert raised, 'expected RuntimeError to propagate'
            assert c.execute("SELECT count(*) FROM identity_links WHERE a=? AND b=?",
                            (a,b)).fetchone()[0] == 0, 'partial link not rolled back'
            assert c.in_transaction is False, 'transaction left open'


if __name__=='__main__':
    test_pass()
    test_apply_rolls_back_on_mid_action_exception()
