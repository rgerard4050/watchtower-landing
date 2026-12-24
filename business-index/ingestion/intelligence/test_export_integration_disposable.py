"""End-to-end CSV export from disposable SQLite and synthetic local profiles."""
import csv, json, tempfile, unittest
from pathlib import Path
from unittest.mock import patch
from audit import connect, digest
import ocala_export

class ExportIntegration(unittest.TestCase):
    def test_full_export_decisions_source_and_provenance(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder); private=root/'private';private.mkdir()
            source=root/'source'/'business-index';(source/'assets').mkdir(parents=True)
            (source/'profiles').mkdir()
            (private/'source.txt').write_text(str(source.parent))
            db=connect(private)
            entries=[]; rows=[]
            try:
                for n in range(16):
                    for suffix in ('a','b') if n in (0,1) else ('a',):
                        ident=f'place-{n:08x}-0000-4000-8000-{(n*2+(suffix=="b")):012x}'
                        name=f'Fixture Company {n}'
                        industry=f'Fixture Industry {n}'
                        address=f'{100+n} Main Street'
                        phone='3525550101' if suffix=='a' else '3525550202'
                        website='https://one.example' if suffix=='a' else 'https://two.example'
                        html=f'<html><h1>{name}</h1></html>'.encode()
                        (source/'profiles'/f'{ident}.html').write_bytes(html)
                        data=dict(id=ident,name=name,address=address,city='Ocala',industry=industry,
                                  website=website,phone=phone,coordinates=None)
                        db.execute('insert into originals values(?,?,?,?,?)',
                                   (ident,digest(html),'fixture',json.dumps(data),'2026-01-01'))
                        entries.append([name,ident,'Ocala','Marion County',industry]);rows.append((ident,n,suffix))
                (source/'assets'/'search-fl.json').write_text(json.dumps(entries))
                a,b=rows[0][0],rows[1][0]
                # match_reviews bootstrapped by audit.connect()
                db.execute("insert into match_reviews(seq,observed,action,a,b,note) values(1,'now','merge',?,?,'fixture')",(a,b))
                db.execute("insert into match_reviews(seq,observed,action,a,b,note,undone_seq) values(2,'now','undo',?,?,'fixture',1)",(a,b))
                db.execute("insert into match_reviews(seq,observed,action,a,b,note) values(3,'now','separate',?,?,'fixture')",(a,b))
                db.execute('insert into facts(id,field,value,source,ref,confidence,kind,fingerprint) values(?,?,?,?,?,?,?,?)',
                           (a,'identity',json.dumps('corroborated'),'fixture','SECRET_OPERATOR_NOTE',1,'accepted','fixture-fingerprint'))
                # Unreviewed contact contradiction and open closure/rights issues.
                conflict=rows[2][0]
                conflict_b=rows[3][0]
                blocked=rows[4][0]
                db.execute("insert into issues(id,field,reason,priority,detail,seen,resolved) values(?,?,?,?,?,?,NULL)",
                           (blocked,'status','rights not established',90,'fixture','now'))
                db.commit()
            finally:
                db.close()
            with patch.object(ocala_export,'PRIVATE',private),patch.object(ocala_export,'ROOT',root):
                ocala_export.export(root/'export')
            def csvrows(name):
                with (root/'export'/name).open(encoding='utf-8-sig',newline='') as f:
                    return list(csv.DictReader(f))
            exported=csvrows('ocala.csv');preview=csvrows('preview.csv')
            self.assertEqual(len(exported),17)
            self.assertEqual(len(preview),15)
            self.assertTrue({a,b,conflict,conflict_b}.issubset({r['id'] for r in exported}))
            self.assertNotIn('SECRET_OPERATOR_NOTE',(root/'export'/'ocala.csv').read_text(encoding='utf-8-sig'))
            self.assertEqual({r['id'] for r in exported},{r[0] for r in rows}-{blocked})
            self.assertIn('unresolved_closure_or_rights',(root/'export'/'ingestion-review.csv').read_text())
            self.assertEqual(json.loads((root/'export'/'counts.json').read_text())['preview'],15)
