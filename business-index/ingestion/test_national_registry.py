import csv
import hashlib
import json
from pathlib import Path
from types import SimpleNamespace
import tempfile
import unittest
from unittest.mock import patch
from urllib.request import Request

from ingest import prepare
from national_registry import PublisherRedirects, SOURCES, download, observations, verify_receipt
from research_registry import reviewed_national_sources


class NationalRegistryTest(unittest.TestCase):
    def test_resume_third_page_and_preserve_checkpoint_bounds(self):
        provider = "ny-dos-active-corporations"
        with tempfile.TemporaryDirectory() as tmp, patch(
            "national_registry.snapshot", return_value=(1, "test")
        ), patch("national_registry.fetch", return_value=(b"test", "text/csv", None)) as fetch:
            dest = Path(tmp)
            result = download(None, provider, dest, 3000, 1, 2)
            fetch.assert_called_once_with(None, SOURCES[provider].data_url(3000, 6000))
            self.assertEqual(result[0][1]["offset"], 6000)
            self.assertEqual(download(None, provider, dest, 3000, 1, 2), result)
            self.assertEqual(fetch.call_count, 1)
            with self.assertRaises(ValueError):
                download(None, provider, dest, 3000, 1)
            with self.assertRaises(ValueError):
                download(None, provider, dest, 3000, 2, 7)
            with self.assertRaises(ValueError):
                download(None, "us-sec-company-tickers", dest, 3000, 1, 1)

    def test_state_and_sec_observations_keep_registration_identity_separate(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            ny_csv = root / "ny.csv"
            with ny_csv.open("w", newline="", encoding="utf-8-sig") as stream:
                csv.writer(stream).writerows([
                    ["dos_id", "current_entity_name", "initial_dos_filing_date", "entity_type"],
                    ["12345", "Acme Holdings LLC", "2020-05-01T00:00:00.000", "DOMESTIC LIMITED LIABILITY COMPANY"],
                    ["bad id!", "Broken Corp", "2020-05-01", "CORP"],
                ])
            ny_receipt = {
                "provider": "ny-dos-active-corporations",
                "collected_at": "2026-12-11T07:31:25+00:00",
                "sha256": hashlib.sha256(ny_csv.read_bytes()).hexdigest(),
                "limit": 3000,
                "offset": 0,
                "page": 0,
                "endpoint": SOURCES["ny-dos-active-corporations"].data_url(3000, 0),
            }
            ny_records = list(observations(ny_csv, ny_receipt))
            self.assertEqual(len(ny_records), 2)
            self.assertEqual(ny_records[0]["entity_kind"], "registration")
            self.assertEqual(ny_records[0]["kind"], "legal_registration")
            self.assertEqual(ny_records[0]["fact"]["registered_on"], "2020-05-01")
            self.assertIn("error", ny_records[1])

            sec_json = root / "sec.json"
            sec_json.write_text(json.dumps({
                "0": {"cik_str": 320193, "ticker": "AAPL", "title": "Apple Inc."},
            }), encoding="utf-8")
            sec_receipt = {
                "provider": "us-sec-company-tickers",
                "collected_at": "2026-12-11T07:31:34+00:00",
                "sha256": hashlib.sha256(sec_json.read_bytes()).hexdigest(),
                "limit": 3000,
                "offset": 0,
                "page": 0,
                "endpoint": SOURCES["us-sec-company-tickers"].data_url(3000, 0),
            }
            sec_records = list(observations(sec_json, sec_receipt))
            self.assertEqual(len(sec_records), 1)
            self.assertEqual(sec_records[0]["entity_kind"], "registration")
            self.assertEqual(sec_records[0]["kind"], "sec_ticker_association")
            self.assertEqual(sec_records[0]["fact"]["identifier"], "0000320193")

    def test_verify_receipt_and_reviewed_sources_stay_disabled(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            provider = "co-sos-business-entities"
            workspace = root / provider
            evidence = workspace / "evidence"
            evidence.mkdir(parents=True)
            csv_bytes = (
                "entityid,entityname,entityformdate,entitytype,entitystatus\n"
                "20201234567,Front Range Co,2020-01-15,Limited Liability Company,Good Standing\n"
            ).encode("utf-8")
            digest = hashlib.sha256(csv_bytes).hexdigest()
            (evidence / digest).write_bytes(csv_bytes)
            endpoint = SOURCES[provider].data_url(3000, 0)
            receipt = {
                "provider": provider,
                "endpoint": endpoint,
                "page": 0,
                "limit": 3000,
                "offset": 0,
                "sha256": digest,
                "bytes": len(csv_bytes),
                "collected_at": "2026-12-11T07:31:45+00:00",
            }
            receipt_file = workspace / "page-0000.receipt.json"
            receipt_file.write_text(json.dumps(receipt), encoding="utf-8")
            (workspace / "snapshot.json").write_text(json.dumps({"publisher_license": "PUBLIC_DOMAIN"}), encoding="utf-8")

            report = reviewed_national_sources(root)
            co_entry = next(item for item in report["definitions"] if item["source_id"] == provider)
            self.assertEqual(co_entry["endpoint_verification"], "bounded_download_verified")
            self.assertEqual(co_entry["activation"], "disabled")
            self.assertEqual(co_entry["redistribution"], "review_required")

            with self.assertRaisesRegex(ValueError, "does not match its receipt"):
                verify_receipt(provider, receipt, endpoint + "&extra=1", digest,
                               __import__("datetime").datetime.fromisoformat(receipt["collected_at"]), "2026-12-11")

            sql_path = root / "out.sql"
            with sql_path.open("w", encoding="utf-8") as out:
                args = SimpleNamespace(
                    format="registry-evidence", input=evidence / digest, archive=root / "archive",
                    sql=sql_path, url=endpoint, source_date="2026-12-11",
                    collected_at=receipt["collected_at"], provider=provider,
                    jurisdiction=None, authority=None, layout=receipt_file,
                    county_code=None, inventory=None, reconciliation=None, batch01_json=None,
                )
                summary = prepare(args, out)
            self.assertEqual(summary["prepared"], {"legal_registration": 1})
            self.assertIn('"entity_kind":"registration"', sql_path.read_text(encoding="utf-8"))

    def test_redirect_handler_rejects_cross_origin_and_http(self):
        handler = PublisherRedirects()
        req = Request("https://data.ny.gov/resource/n9v6-gdp6.csv")
        for bad in ("http://data.ny.gov/resource/n9v6-gdp6.csv", "https://evil.example.test/file.csv"):
            with self.assertRaisesRegex(ValueError, "Unexpected publisher redirect"):
                handler.redirect_request(req, None, 302, "Found", {}, bad)


if __name__ == "__main__":
    unittest.main()
