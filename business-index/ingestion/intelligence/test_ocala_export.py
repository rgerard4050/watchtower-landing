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
                               ("Schoolhouse", "Public School")]:
            self.assertEqual(reason(record(name, industry=industry)), "noncommercial")
        self.assertIsNone(reason(record("Main Street Bank", industry="Bank")))
