"""Targeted regression: industry-contradiction veto in auto-resolution and maintenance."""
import sqlite3
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path

import auto_resolution
import maintenance
from audit import connect, pack, fact, issue


def rec(rid, name, industry, phone="3525550101", website="https://acme.example"):
    return dict(id=rid, name=name, address="1 Main St, Ocala, FL 34471",
                street="1 Main St", city="Ocala", state="FL", county="12083",
                phone=phone, website=website, industry=industry,
                coordinates=[29.18, -82.1], suite=None, parent=None,
                franchise=None, establishment=None, social=None,
                status=None, historical=None, hours=None, imagery=None)


class IndustryVetoAutoResolution(unittest.TestCase):
    def test_different_industry_blocks_merge(self):
        x = rec('x', 'Acme', "Retail"); y = rec('y', 'Acme', "Restaurant")
        self.assertIsNone(auto_resolution.classify(0.95, x, y))

    def test_different_template_blocks_merge(self):
        x = rec('x', 'Acme', "Retail"); y = rec('y', 'Acme', "Healthcare")
        self.assertIsNone(auto_resolution.classify(0.95, x, y))

    def test_same_industry_allows_merge(self):
        x = rec('x', 'Acme', "Retail"); y = rec('y', 'Acme', "Retail")
        self.assertEqual(auto_resolution.classify(0.95, x, y)[0], "merge")


class IndustryVetoMaintenance(unittest.TestCase):
    def test_different_template_skips_link(self):
        with tempfile.TemporaryDirectory() as folder:
            c = connect(Path(folder))
            try:
                data = {
                    'a': rec('a', 'Acme', 'Retail'),
                    'b': rec('b', 'Acme', 'Restaurant'),
                }
                c.execute("INSERT INTO originals VALUES(?,?,?,?,?)", ('a', 's', 't', pack(data['a']), 'now'))
                c.execute("INSERT INTO originals VALUES(?,?,?,?,?)", ('b', 's', 't', pack(data['b']), 'now'))
                c.execute("INSERT INTO pairs VALUES('a','b','name,address,phone,site',1.0)")
                n = maintenance.resolve_pairs(c, data)
                self.assertEqual(n, 0)
                self.assertEqual(c.execute("SELECT count(*) FROM identity_links WHERE active=1").fetchone()[0], 0)
                issues = c.execute("SELECT count(*) FROM issues WHERE reason LIKE '%industry%'").fetchone()[0]
                self.assertGreater(issues, 0)
            finally:
                c.close()


if __name__ == '__main__':
    unittest.main()
