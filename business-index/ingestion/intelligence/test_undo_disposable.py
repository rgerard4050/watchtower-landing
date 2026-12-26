import tempfile, unittest
from pathlib import Path
from audit import connect, pack, fact, issue
from engine import correct, get

class UndoDisposable(unittest.TestCase):
    def test_two_undos_restore_original(self):
        with tempfile.TemporaryDirectory() as folder:
            c=connect(Path(folder))
            try:
                c.execute('insert into originals values(?,?,?,?,?)',('a','sha','fixture',pack({'name':'V0','industry':'Retail'}),'now'))
                fact(c,'a','name','ACCEPTED','source','ref',1,'accepted','now','now')
                issue(c,'a','name','review',50,'fixture')
                correct(c,'a','name','V1','review')
                self.assertIsNotNone(c.execute("select resolved from issues where id='a' and field='name' and reason='review'").fetchone()[0])
                correct(c,'a','name','V2','review')
                self.assertEqual(get(c,'a')['name'],'V2')
                correct(c,'a','name',None,'review',True)
                self.assertEqual(get(c,'a')['name'],'V1')
                self.assertIsNone(c.execute("select resolved from issues where id='a' and field='name' and reason='review'").fetchone()[0])
                correct(c,'a','name',None,'review',True)
                self.assertEqual(get(c,'a')['name'],'ACCEPTED')
                with self.assertRaisesRegex(ValueError,'No correction left'):
                    correct(c,'a','name',None,'review',True)
            finally:
                c.close()
