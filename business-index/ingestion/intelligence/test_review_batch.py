"""Disposable SQLite regression for batch canonical-merge collisions."""
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import review

class BatchDecisionTests(unittest.TestCase):
    def test_second_merge_sharing_record_is_rejected_and_rolled_back(self):
        with tempfile.TemporaryDirectory() as folder:
            c = sqlite3.connect(Path(folder) / 'review.sqlite')
            c.row_factory = sqlite3.Row
            c.executescript("""CREATE TABLE match_reviews(seq INTEGER PRIMARY KEY,observed TEXT,action TEXT,a TEXT,b TEXT,note TEXT,undone_seq INTEGER,prior_link TEXT);
                CREATE TABLE identity_links(a TEXT,b TEXT,reason TEXT,first_seen TEXT,last_seen TEXT,active INTEGER,PRIMARY KEY(a,b));""")
            active = {}
            with patch.object(review, 'snapshot', side_effect=lambda _c,a,b: {'a':a,'b':b}):
                c.execute('BEGIN IMMEDIATE')
                review.record_action(c,active,dict(action='merge',a='A',b='B',confirmed=True,snapshot={'a':'A','b':'B'}))
                with self.assertRaises(review.Conflict):
                    review.record_action(c,active,dict(action='merge',a='C',b='B',confirmed=True,snapshot={'a':'C','b':'B'}))
                c.rollback()
            self.assertEqual(c.execute('SELECT count(*) FROM match_reviews').fetchone()[0],0)
            self.assertEqual(c.execute('SELECT count(*) FROM identity_links').fetchone()[0],0)
            c.close()
