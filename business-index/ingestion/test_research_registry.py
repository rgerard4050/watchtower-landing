import csv
from pathlib import Path
import tempfile
import unittest

from research_registry import DATASETS, read_csv, validate_package


class ResearchRegistryTest(unittest.TestCase):
    def write(self, file, records):
        with file.open("w", newline="", encoding="utf-8-sig") as stream:
            csv.writer(stream).writerows([
                ["source_id", "name", "publisher", "endpoint_url", "permission_url", "status", "example_sql"],
                *records,
            ])

    def row(self, key, status="researched", url="https://data.example.org/source"):
        return [key, "Title, with comma", "Publisher", url, "https://data.example.org/terms",
                status, "select value\nfrom source"]

    def test_package_admits_research_but_does_not_activate_it(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory)
            for dataset, count in DATASETS.items():
                self.write(path / f"{dataset}.csv", [self.row(f"source-{i}") for i in range(count)])
            result = validate_package(path)
            self.assertEqual(len(result["definitions"]), 101)
            first = result["definitions"][0]
            self.assertEqual(first["name"], "Title, with comma")
            self.assertEqual(first["research_fields"]["example_sql"], "select value\nfrom source")
            self.assertEqual(first["activation"], "disabled")
            self.assertEqual(first["redistribution"], "review_required")
            dataset = next(iter(DATASETS))
            self.write(path / f"{dataset}.csv", [self.row("duplicate")] * DATASETS[dataset])
            with self.assertRaisesRegex(ValueError, "duplicate source ID"):
                validate_package(path)

    def test_rejects_approval_and_credentialed_endpoint(self):
        with tempfile.TemporaryDirectory() as directory:
            file = Path(directory) / "sources.csv"
            for row, error in (
                (self.row("sample", status="approved"), "cannot grant approval"),
                (self.row("sample", url="https://user:pass@data.example.org/source"), "credential-free"),
            ):
                self.write(file, [row])
                with self.assertRaisesRegex(ValueError, error):
                    list(read_csv(file, "sample"))
