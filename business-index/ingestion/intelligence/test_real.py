"""Private integration tests use recorded evidence only and roll back their checks."""
from engine import *
from webcheck import fetch
from report import metrics
from media import check_media
import json
import tempfile
import engine
import audit
from unittest import mock
from pathlib import Path
import unittest
import shutil
class CountyAudit(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._temporary=tempfile.TemporaryDirectory()
        target=Path(cls._temporary.name)
        with connect(readonly=True) as source:
            destination=connect(target)
            try:
                source.backup(destination)
            finally:
                destination.close()
        cls.db=connect(target)
        cls.base=originals(cls.db)
    @classmethod
    def tearDownClass(cls):
        cls.db.close()
        cls._temporary.cleanup()
    def setUp(self):self.db.execute('savepoint checks')
    def tearDown(self):
        self.db.execute('rollback to checks')
        self.db.execute('release checks')
    def test_scope(self):
        self.assertEqual(len(self.base),8340)
        self.assertEqual(len({d['industry'] for d in self.base.values()}),921)
        self.assertTrue(all(d['city'] in CITIES and template(d['industry']) in RULES for d in self.base.values()))
        self.assertEqual(7475,sum(bool(d['coordinates']) for d in self.base.values()))
        self.assertEqual(8340*len(FIELDS),self.db.execute("select count(*) from facts where kind='baseline'").fetchone()[0])
    def test_correction_priority_and_undo(self):
        row=self.db.execute("select id,value,ref from facts where kind='candidate' and field='name' and id like 'place-e5f0f6%' limit 1").fetchone()
        i=row[0];original=self.base[i]['name'];new=json.loads(row['value'])
        self.assertNotEqual(original,new)
        correct(self.db,i,'name',new,row['ref'])
        fact(self.db,i,'name',original,'Overture reimport',i,None,'accepted')
        self.assertEqual(get(self.db,i)['name'],new)
        self.assertEqual(effective(self.db)[i]['name'],new)
        correct(self.db,i,'name',None,'restore baseline',True)
        self.assertEqual(get(self.db,i)['name'],original)
        self.assertEqual(originals(self.db)[i]['name'],original)
    def test_reconciliation(self):
        for i in self.base:
            if i.startswith('place-e5f0f6'):
                e={r['field']:json.loads(r['value']) for r in self.db.execute("select * from facts where id=? and kind='candidate'",(i,))}
                line,city,state,_=e['address'].split(', ')
                e.update(street=line,city=city,state=state)
                self.assertTrue(compare(self.db,self.base[i],e,'listed public website',self.base[i]['website'])[1])
                e['multiple']=True
                self.assertFalse(compare(self.db,self.base[i],e,'listed public website',self.base[i]['website'])[1])
                return
        self.fail('Missing benchmark subject')
    def test_rights(self):
        public=check_media(self.db,self.base)
        self.assertGreaterEqual(len(public),2)
        for i,entries in public.items():
            self.assertIn(i,self.base)
            self.assertTrue(all(e['source'] and e['license'] and e['credit'] for e in entries))
    def test_website_failure_not_closure(self):
        for row in self.db.execute('select id from jobs where attempts>0'):
            self.assertEqual(get(self.db,row[0])['status'],self.base[row[0]]['status'])
    def test_correction_undo_reopens_issue(self):
        row=self.db.execute("select id,value,ref from facts where kind='candidate' and field='name' and id like 'place-e5f0f6%' limit 1").fetchone()
        i=row[0]
        reason='c4 reopen test'
        audit.issue(self.db,i,'name',reason,50,'test')
        self.assertIsNone(self.db.execute("select resolved from issues where id=? and field='name' and reason=?",(i,reason)).fetchone()[0])
        correct(self.db,i,'name',json.loads(row['value']),reason)
        self.assertIsNotNone(self.db.execute("select resolved from issues where id=? and field='name' and reason=?",(i,reason)).fetchone()[0])
        correct(self.db,i,'name',None,reason,True)
        self.assertIsNone(self.db.execute("select resolved from issues where id=? and field='name' and reason=?",(i,reason)).fetchone()[0])
    def test_ingest_batch_rejects_unapproved_media(self):
        with tempfile.TemporaryDirectory() as td:
            td=Path(td)
            (td/'policy.json').write_text('{}',encoding='utf-8')
            (td/'rights.json').write_text(json.dumps([{'id':'place-TESTMEDIA','approved':False}]),encoding='utf-8')
            feed=td/'feed.json'
            feed.write_text(json.dumps({'source':'Overture','license':'CC-BY-4.0','release':'2026-11-18',
                'records':[{'source_id':'TESTMEDIA','name':'Test Media Cafe','address':'1 Test St, Ocala, FL 34471',
                           'city':'Ocala','state':'FL','county':'12083','media':'test.jpg','website':'https://example.com'}]}),encoding='utf-8')
            with mock.patch.object(engine,'ROOT',td):
                with self.assertRaises(ValueError):
                    engine.ingest_batch(self.db, feed)
if __name__=='__main__':unittest.main()
