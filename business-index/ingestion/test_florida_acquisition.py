import sqlite3
import tempfile
import unittest
from pathlib import Path
import os

import duckdb
from acquire_overture import ASSET_PREFIX, RELEASE
from florida_county import save_once, tiles, validate, scan_filters
from florida_inventory import counties, candidates, store_counts, digest, bounds


class FloridaTests(unittest.TestCase):
    def test_counties(self):
        catalog = counties()
        self.assertEqual(len(catalog),67)
        self.assertEqual(catalog["12083"]["dbpr_code"],"52")
        self.assertEqual(catalog["12086"]["dbpr_code"],"23")
        for r in catalog.values():
            x,y,u,v = bounds(r)
            slices = tiles(r)
            self.assertAlmostEqual(sum((e-w)*(n-s) for w,s,e,n in slices),(u-x)*(v-y))
            self.assertTrue(all(0<e-w<=1 and 0<n-s<=1 for w,s,e,n in slices))

    def test_equal_name_zip_preserves_locations(self):
        rows = [("a","Acme",None,"34471","10 Main"),("b","ACME",None,"34471-1111","12 Main")]
        self.assertEqual(candidates(rows+rows),[["overture:place:a","overture:place:b"]])
        self.assertFalse(candidates(rows[:1]*2))

    def test_missing_zip(self):
        self.assertFalse(candidates([("a","Acme",None,None),("b","Acme",None,"")]))

    def test_checkpoint_integrity(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp)/"checkpoint.json"
            save_once(p,{"rows":2})
            before = p.stat().st_mtime_ns
            save_once(p,{"rows":2})
            self.assertEqual(before,p.stat().st_mtime_ns)
            with self.assertRaises(ValueError):
                save_once(p,{"rows":3})

    def test_slice_guards(self):
        box = bounds(counties()["12083"])
        m = dict(bbox=box,county_geoid="12083",release=RELEASE,
                 assets=[{"url":ASSET_PREFIX+"part-a.zstd.parquet"}],parquet_records=1)
        validate(m,"12083",box)
        for k,v in dict(excluded_existing_bbox=[1,2,3,4],release="latest",parquet_records=35001,
                        county_geoid="12001",assets=[],bbox=[0,0,1,1]).items():
            with self.assertRaises(ValueError):
                validate({**m,k:v},"12083",box)

    def test_pushdown_evidence(self):
        self.assertEqual(list(scan_filters({"Function":"FILTER","Filters":"bbox"})),[])
        self.assertEqual(list(scan_filters([{"Function":"READ_PARQUET","Filters":"bbox"}])),["bbox"])

    def test_read_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            for ext,engine in ((".sqlite",sqlite3),(".duckdb",duckdb)):
                p = Path(tmp)/("sample"+ext)
                db = engine.connect(str(p))
                db.execute("create table businesses(id integer)")
                db.execute("insert into businesses values (1),(2)")
                db.commit()
                db.close()
                before = digest(p)
                self.assertEqual(list(store_counts(p).values()),[2])
                self.assertEqual(digest(p),before)
                Path(str(p)+"-wal").touch()
                with self.assertRaises(ValueError):
                    store_counts(p)


    @unittest.skipUnless(os.environ.get("WT_FLORIDA_LOCAL_TEST")=="1","requires local acquisition artifacts")
    def test_marion_replay_and_full_rows(self):
        from florida_county import run
        from florida_inventory import OUT, geo, receipt
        import json
        checkpoint = OUT/"12083-checkpoint.json"
        before = digest(checkpoint)
        result = run()
        self.assertEqual(digest(checkpoint),before)
        self.assertEqual(result["reconciliation"]["added"],[])
        self.assertEqual(result["reconciliation"]["missing"],[])
        self.assertEqual(result["quality"]["boundary"],0)
        paths = json.loads((OUT/"inventory.json").read_bytes())["artifacts"]
        prior = [str(receipt(Path(p))[1]) for p,m in paths.items()
                 if m["excluded"] or Path(p).parent.name=="Overture"]
        self.assertEqual(len(prior),2)
        fresh = str(OUT/"12083/places.parquet")
        with geo() as db:
            for a,b in ((prior,fresh),(fresh,prior)):
                diff = db.execute("select count(*) from (from read_parquet(?) except all from read_parquet(?))",
                                  [a,b]).fetchone()[0]
                self.assertEqual(diff,0)


if __name__=="__main__":
    unittest.main()
