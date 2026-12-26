import json
import unittest

from ocala_export import reason, select


def record(name, address="12 North Main Street Suite 4", **fields):
    return dict({"name": name, "address": address, "id": "a", "city": "Ocala",
                 "industry": "Retail", "source": "test", "sha": "", "created": "",
                 "evidence": []}, **fields)


class OcalaExport(unittest.TestCase):
    def test_normalization_and_lineage(self):
        rows = [record("A & B, LLC"), record("A and B", "12 N Main St #4", id="b"),
                record("A & B, LLC", id="c", phone="123")]
        clean, rejected = select(rows)
        self.assertEqual(clean, select(reversed(rows))[0])
        self.assertEqual([r["id"] for r in clean], ["c"])
        self.assertEqual(len(rejected), 2)
        self.assertEqual({r["id"] for r in json.loads(clean[0]["provenance"])}, {"a", "b", "c"})

    def test_conflicting_contacts_remain_distinct(self):
        rows = [record("Example Shop", id="a", phone="352-555-0101", website="https://one.example"),
                record("Example Shop", id="b", phone="352-555-0202", website="https://two.example")]
        clean, rejected = select(rows)
        self.assertEqual({r["id"] for r in clean}, {"a", "b"})
        self.assertFalse(rejected)
        self.assertEqual(clean, select(reversed(rows))[0])

    def test_matching_contacts_still_consolidate(self):
        rows = [record("Example Shop", id="a", phone="(352) 555-0101", website="https://www.one.example"),
                record("Example Shop", id="b", phone="3525550101", website="https://one.example")]
        clean, rejected = select(rows)
        self.assertEqual(len(clean), 1)
        self.assertEqual(len(rejected), 1)
        self.assertEqual({r["id"] for r in json.loads(clean[0]["provenance"])}, {"a", "b"})

    def test_operator_separate_overrides_identical_contacts(self):
        rows = [record('Example Shop', id='a', phone='3525550101'),
                record('Example Shop', id='b', phone='3525550101')]
        clean, rejected = select(rows, {('a','b'): 'separate'})
        self.assertEqual({r['id'] for r in clean}, {'a','b'})
        self.assertFalse(rejected)

    def test_disposable_operator_merge_separate_and_undo(self):
        import sqlite3
        import tempfile
        from pathlib import Path
        from review import decisions
        with tempfile.TemporaryDirectory() as folder:
            db=sqlite3.connect(Path(folder)/'decisions.sqlite')
            db.row_factory=sqlite3.Row
            try:
                db.execute('CREATE TABLE match_reviews(seq INTEGER PRIMARY KEY, observed TEXT, action TEXT, a TEXT, b TEXT, note TEXT, undone_seq INTEGER, prior_link TEXT)')
                rows=[record('Example Shop',id='a',phone='3525550101',website='https://one.example'),
                      record('Example Shop',id='b',phone='3525550202',website='https://two.example')]
                def exported():
                    active={tuple(sorted(pair)): entry['action'] for pair,entry in decisions(db).items()}
                    return select(rows,active)
                self.assertEqual(len(exported()[0]),2)
                db.execute("INSERT INTO match_reviews(seq,action,a,b) VALUES(1,'merge','a','b')")
                self.assertEqual(len(exported()[0]),1)
                db.execute("INSERT INTO match_reviews(seq,action,a,b,undone_seq) VALUES(2,'undo','a','b',1)")
                self.assertEqual(len(exported()[0]),2)
                db.execute("INSERT INTO match_reviews(seq,action,a,b) VALUES(3,'separate','a','b')")
                self.assertEqual(len(exported()[0]),2)
            finally:
                db.close()

    def test_public_provenance_allowlist_excludes_internal_ref(self):
        from pathlib import Path
        source = Path(__file__).with_name('ocala_export.py').read_text(encoding='utf-8')
        self.assertIn('row["evidence"].append({k: fact[k] for k in ("field", "source", "verified", "kind")})', source)
        self.assertNotIn('row["evidence"].append(dict(fact))', source)

    def test_branches_suites_and_city(self):
        rows = [record("A Tan Usa", "2701 SW College Rd Ste 101"),
                record("A Tan Usa", "2023 E Silver Springs Blvd Ste 203", id="b"),
                record("A Tan Usa", "2701 SW College Rd Ste 102", id="c"),
                record("Elsewhere", city="Belleview", id="d")]
        self.assertEqual({r["id"] for r in select(rows)[0]}, {"a", "b", "c"})

    def test_address_enrichment(self):
        for name in ("1001 s pine ave", "3080 se maricamp rd", "4025 sw college rd",
                     "5200 s pine ave", "123 North Main Street, Ocala, FL"):
            self.assertEqual(reason(record(name)), "name_enrichment")
        for name in ("100 Proof Saloon", "1027 Fitness", "7 Days Food Store"):
            self.assertIsNone(reason(record(name)))

    def test_noncommercial(self):
        for name, industry in [("8th Street Elementary", "Movie Theater"),
                               ("320 Military Police Company", "Office"),
                               ("911 Cell Phone Bank", "Atm"),
                               ("Florida Department of Health", "Clinic"),
                               ("Schoolhouse", "Public School"),
                               ("Ocala Islamic Center", "Community Center")]:
            self.assertEqual(reason(record(name, industry=industry)), "noncommercial")
        self.assertIsNone(reason(record("Main Street Bank", industry="Bank")))

    def test_ambiguous_missing_contact_quarantined(self):
        # Row c has no phone: compatible with both conflicting-phone clusters → ambiguous.
        rows = [record("Dup Shop", id="a", phone="3525550101"),
                record("Dup Shop", id="b", phone="3525550202"),
                record("Dup Shop", id="c")]
        clean, rejected = select(rows)
        self.assertEqual({r["id"] for r in clean}, {"a", "b"})
        self.assertEqual({row["id"] for row, why in rejected if why == "ambiguous_duplicate_contact"}, {"c"})

