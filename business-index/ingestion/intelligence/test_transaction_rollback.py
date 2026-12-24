"""Focused rollback regression: partial writes must never survive failed review actions."""
import sqlite3
import unittest
from unittest.mock import patch
import review

class RollbackTest(unittest.TestCase):
    def test_review_apply_rollback_on_mid_action_failure(self):
        c=sqlite3.connect(':memory:')
        c.row_factory=sqlite3.Row
        def partial_then_fail(db,active,request):
            db.execute('create table partial_probe(value text)')
            db.execute("insert into partial_probe values('partial')")
            raise RuntimeError('injected failure after partial write')
        with patch.object(review,'record_action',partial_then_fail):
            with self.assertRaisesRegex(RuntimeError,'injected failure'):
                review.apply(c,{'version':0,'action':'flag'})
        self.assertFalse(c.in_transaction)
        self.assertIsNone(c.execute("select name from sqlite_master where name='partial_probe'").fetchone())
        self.assertIsNone(c.execute("select name from sqlite_master where name='match_reviews'").fetchone())
        c.close()

if __name__=='__main__':
    unittest.main()
