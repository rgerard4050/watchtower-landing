import csv
import hashlib
import json
from pathlib import Path
import tempfile
import unittest

import taxonomy_v2 as tax


def prior(label, *matches, count=1):
    return dict(label=label, matches=list(matches), count=count, ambiguous=len(matches)>1,
                selected=matches[0] if matches else "universal")


class MappingTests(unittest.TestCase):
    def test_required_routes(self):
        expected = {
            "Auto Body Shop": ("automotive", None),
            "Auto Parts Store": ("automotive", "retail"),
            "Auto Insurance": ("professional", "automotive"),
            "Massage Therapy": ("personal", None),
            "Convenience Store": ("retail", None),
            "Coffee Shop": ("restaurant", None),
            "Medical Spa": ("healthcare", "personal"),
            "Money Transfer Service": ("finance", None),
            "Bank Or Credit Union": ("finance", None),
            "Outpatient Care Facility": ("healthcare", None),
            "Self Storage Facility": ("storage", None),
            "Social Or Community Service": ("community", None),
        }
        for label, pair in expected.items():
            with self.subTest(label=label):
                r = tax.resolve(label, prior(label))
                self.assertEqual((r["primary"],r["secondary"]), pair)
                self.assertTrue(r["rationale"])
                self.assertFalse(r["review"])

    def test_precedence(self):
        for label, previous, primary in [
            ("Retirement Home","automotive","residential"),
            ("Paintball","contractor","recreation"),
            ("Home Automation","automotive","technology"),
            ("Marketing Agency","retail","professional"),
            ("Sports Medicine","recreation","healthcare"),
        ]:
            r = tax.resolve(label, prior(label, previous))
            self.assertEqual((r["primary"],r["rule"]), (primary,"exception"))
        for matches in [("automotive","professional"),("professional","automotive")]:
            self.assertEqual(tax.resolve("Auto Insurance",prior("Auto Insurance",*matches))["primary"],
                             "professional")

    def test_ambiguous_without_exception(self):
        row = prior("Unreviewed Hybrid","healthcare","retail")
        result = tax.resolve(row["label"],row)
        self.assertEqual((result["rule"],result["primary"]), ("ambiguous","universal"))
        self.assertTrue(result["review"])

    def test_exact_only_and_unknown(self):
        for label in ("Coffee Shop Equipment","Bankruptcy","Medical Spa Supplier","Auto Insurance Plus",
                      "bank", "Bank ", "Not Listed"):
            self.assertTrue(tax.resolve(label, prior(label))["review"])
        self.assertTrue(tax.resolve("Bank", None)["review"])
        self.assertEqual(tax.resolve("Clinic", prior("Clinic","healthcare"))["rule"], "inherited")

    def test_no_duplicate_rules_or_labels(self):
        self.assertFalse(tax.OVERRIDES.keys() & tax.EXACT.keys())
        with self.assertRaises(ValueError):
            tax.compile_rules([("retail",None,"duplicate","Store|Store")])
        with self.assertRaises(ValueError):
            tax.build(["A"], [prior("A"),prior("A")])
        with self.assertRaises(ValueError):
            tax.build(["B"], [prior("A")])

    def test_replay_and_order(self):
        labels = ["Bank","Unknown","Auto Insurance","Atm"]
        rows = [prior("Bank"),prior("Unknown",count=2),prior("Auto Insurance","automotive","professional"),
                prior("Atm")]
        self.assertEqual(tax.build(labels,rows),tax.build(labels,rows[::-1]))
        with tempfile.TemporaryDirectory() as folder:
            src = Path(folder)
            dest = src/"test"
            raw = json.dumps(sorted(labels),separators=(",",":")).encode()
            (src/"labels.json").write_bytes(raw)
            (src/"validation.json").write_text(json.dumps(dict(mappings=rows,records=5,
                sha256=hashlib.sha256(raw).hexdigest())))
            tax.generate(src,dest)
            first = {p.name:p.read_bytes() for p in dest.iterdir()}
            tax.generate(src,dest)
            self.assertEqual(first,{p.name:p.read_bytes() for p in dest.iterdir()})
            with (dest/"fallback-ranked.csv").open(newline="") as f:
                self.assertEqual([r["label"] for r in csv.DictReader(f)],["Unknown","Atm","Bank"])
            (dest/"labels.json").write_bytes(b"prior work")
            with self.assertRaises(ValueError):
                tax.generate(src,dest)
            self.assertEqual((dest/"labels.json").read_bytes(), b"prior work")


class PolicyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        p = Path(__file__).resolve().parents[3]/"docs"/"sentinel-bi-iam-drafts.json"
        cls.policy = json.loads(p.read_bytes())

    def test_no_model_allow(self):
        self.assertNotIn("classification", self.policy)
        deny, = self.policy["classifier"]["inactive"]["Statement"]
        self.assertEqual((deny["Effect"],deny["Action"],deny["Resource"]), ("Deny","bedrock:*","*"))
        self.assertNotIn("Condition",deny)

    def test_stream_is_pinned(self):
        logs, = self.policy["research"]["Statement"]
        self.assertEqual(logs["Action"],"logs:PutLogEvents")
        self.assertNotIn("*",logs["Resource"])
        self.assertTrue(logs["Resource"].endswith(":log-stream:review/APPROVED_RUN_ID"))

    def test_write_scope(self):
        obj, key = self.policy["archive"]["Statement"]
        self.assertEqual((obj["Action"],key["Action"]),("s3:PutObject","kms:GenerateDataKey"))
        self.assertTrue(obj["Resource"].endswith("/evidence/v1/APPROVED_CONTENT_SHA256"))
        self.assertNotIn("*",obj["Resource"])
        self.assertEqual(obj["Condition"]["Bool"]["aws:SecureTransport"],"true")
        conditions = obj["Condition"]["StringEquals"]
        self.assertEqual(conditions["s3:if-none-match"],"*")
        self.assertEqual(conditions["s3:x-amz-server-side-encryption-aws-kms-key-id"],key["Resource"])
        self.assertEqual(key["Condition"]["StringEquals"]["kms:EncryptionContext:aws:s3:arn"],obj["Resource"])
