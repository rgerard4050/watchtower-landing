"""Focused rollback regression: partial writes must never survive failed review actions."""
import sqlite3
import unittest
from unittest.mock import patch
import review
from audit import connect
from pathlib import Path
import tempfile


def db_snapshot(c):
    """Return a deterministic snapshot of every row in every user table."""
    tables = [r[0] for r in c.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    )]
    out = {}
    for t in tables:
        cols = [r[1] for r in c.execute(f'PRAGMA table_info({t})').fetchall()]
        rows = [tuple(r[col] for col in cols) for r in c.execute(f'SELECT * FROM {t} ORDER BY ' + ', '.join(cols))]
        out[t] = rows
    return out


class RollbackTest(unittest.TestCase):
    def test_review_apply_rollback_on_mid_action_failure(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        c = connect(Path(folder.name))
        self.assertEqual(c.execute('PRAGMA foreign_keys').fetchone()[0], 1)
        before = db_snapshot(c)
        def partial_then_fail(db, active, request):
            db.execute('create table partial_probe(value text)')
            db.execute("insert into partial_probe values('partial')")
            raise RuntimeError('injected failure after partial write')
        with patch.object(review, 'record_action', partial_then_fail):
            with self.assertRaisesRegex(RuntimeError, 'injected failure'):
                review.apply(c, {'version': 0, 'action': 'flag'})
        self.assertFalse(c.in_transaction)
        self.assertIsNone(c.execute("select name from sqlite_master where name='partial_probe'").fetchone())
        self.assertEqual(c.execute('select count(*) from match_reviews').fetchone()[0], 0)
        self.assertEqual(c.execute('select count(*) from identity_links').fetchone()[0], 0)
        self.assertEqual(db_snapshot(c), before)
        c.close()


if __name__ == '__main__':
    unittest.main()
