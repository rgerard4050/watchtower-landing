import tempfile, unittest
from pathlib import Path
from audit import connect, pack, fact, issue, FIELDS, reconcile_missing_issues
from engine import correct, get

ID='place-00000000-0000-0000-0000-000000000000'

class ReconcileMissing(unittest.TestCase):
    def setUp(self):
        folder=tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.c=connect(Path(folder.name))
        self.addCleanup(self.c.close)
        data={f:None for f in FIELDS}
        data.update(name='Fixture Business',industry='Retail')
        self.c.execute('insert into originals values(?,?,?,?,?)',(ID,'sha','fixture',pack(data),'now'))
        self.snapshot=self.c.execute("select data from originals where id=?",(ID,)).fetchone()[0]
        issue(self.c,ID,'website','missing',20)

    def originals_unchanged(self):
        self.assertEqual(self.c.execute("select data from originals where id=?",(ID,)).fetchone()[0],self.snapshot)

    def resolved(self):
        return self.c.execute("select resolved from issues where id=? and field='website' and reason='missing'",(ID,)).fetchone()[0]

    def test_baseline_noop_and_originals_unchanged(self):
        self.assertEqual(reconcile_missing_issues(self.c),(0,0))
        self.originals_unchanged()

    def test_blank_string_stays_missing(self):
        fact(self.c,ID,'website','   ','source','ref',1,'accepted','now','now')
        self.assertEqual(reconcile_missing_issues(self.c),(0,0))
        self.originals_unchanged()

    def test_accepted_fact_resolves_then_idempotent(self):
        fact(self.c,ID,'website','https://example.com','source','ref',1,'accepted','now','now')
        self.assertEqual(reconcile_missing_issues(self.c),(1,0))
        self.assertIsNotNone(self.resolved())
        self.assertEqual(reconcile_missing_issues(self.c),(0,0))
        self.assertIsNotNone(self.resolved())
        self.originals_unchanged()

    def test_correction_resolves_and_undo_reopens(self):
        correct(self.c,ID,'website','https://example.com','populate for test')
        self.assertEqual(get(self.c,ID)['website'],'https://example.com')
        self.assertEqual(reconcile_missing_issues(self.c),(1,0))
        self.assertIsNotNone(self.resolved())
        correct(self.c,ID,'website',None,'populate for test',True)
        self.assertIsNone(get(self.c,ID)['website'])
        self.assertEqual(reconcile_missing_issues(self.c),(0,1))
        self.assertIsNone(self.resolved())
        self.assertEqual(reconcile_missing_issues(self.c),(0,0))
        kinds=[r[0] for r in self.c.execute("select kind from facts where id=? and field='website' and kind in ('correction','undo')",(ID,))]
        self.assertEqual(kinds,['correction','undo'])
        self.originals_unchanged()

if __name__=='__main__':
    unittest.main()
