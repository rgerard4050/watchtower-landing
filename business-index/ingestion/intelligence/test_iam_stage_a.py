import json, unittest
from pathlib import Path
from unittest.mock import patch
import credential_validation as cv

IAM = Path(__file__).resolve().parents[3] / "docs" / "sentinel-bi-iam-drafts.json"

class IamStructuralTests(unittest.TestCase):
    def setUp(self):
        self.d = json.loads(IAM.read_text())

    def test_classifier_trust_local_operator(self):
        tp = self.d["classifier"]["trust_policy"]
        stmt = tp["Statement"][0]
        self.assertIn("AWS", stmt["Principal"])
        self.assertTrue(stmt["Condition"]["Bool"]["aws:MultiFactorAuthPresent"] == "true")

    def test_no_wildcard_in_archive_boundary(self):
        for s in self.d["archive"]["permission_boundary"]["Statement"]:
            if s["Effect"] == "Allow":
                self.assertNotEqual(s["Resource"], "*")

    def test_placeholders_unresolved(self):
        raw = IAM.read_text()
        self.assertIn("BUCKET_NAME", raw)
        self.assertIn("KEY_ID", raw)

    def test_region_conditions(self):
        pol = self.d["classifier"]["proposed_activation"]
        self.assertEqual(pol["Statement"][0]["Condition"]["StringEquals"]["aws:RequestedRegion"], "us-east-2")

    def test_negative_identity(self):
        with self.assertRaises(PermissionError):
            cv.validate_identity({"Account": "000", "Arn": "arn:...:role/x"}, "us-east-2", "SentinelBI-Classifier", True)
        with self.assertRaises(PermissionError):
            cv.validate_identity({"Account": "402954121682", "Arn": "arn:...:role/AccountFullAccessRole"}, "us-east-2", "SentinelBI-Classifier", True)
        with self.assertRaises(PermissionError):
            cv.validate_identity({"Account": "402954121682", "Arn": "arn:...:role/x"}, "us-east-1", "SentinelBI-Classifier", True)
        with self.assertRaises(PermissionError):
            cv.validate_identity({"Account": "402954121682", "Arn": "arn:...:role/x"}, "us-east-2", "BadRole", True)
        with self.assertRaises(PermissionError):
            cv.validate_identity({"Account": "402954121682", "Arn": "arn:...:role/x"}, "us-east-2", "SentinelBI-Classifier", False)
        with self.assertRaises(PermissionError):
            cv.no_fallback(False)


class StsIdentityTests(unittest.TestCase):
    def setUp(self):
        self.session = "offline-check"
        self.prefix = "arn:aws:sts::402954121682:assumed-role/"
        self.arn = self.prefix + "SentinelBI-Classifier/" + self.session
        self.identity = {"Account": "402954121682", "Arn": self.arn,
                         "UserId": "AROAEXAMPLE1234567890:" + self.session,
                         "ResponseMetadata": {"HTTPStatusCode": 200}}

    def check(self, response, role=cv.APPROVED_ROLE, region=cv.APPROVED_REGION, present=True):
        return cv.validate_identity(response, region, role, present)

    def test_valid_scoped_sessions(self):
        for session in ("offline-check", "bi.operator+1@example.org", "x"*64):
            response = dict(self.identity, Arn=self.arn.replace(self.session, session),
                            UserId="AROAEXAMPLE1234567890:" + session)
            self.assertTrue(self.check(response))

    def test_actual_role_overrides_claim(self):
        for role in ("AccountFullAccessRole", "AdministratorAccess", "OtherRole",
                     "SentinelBI-ClassifierExtra", "sentinelbi-classifier"):
            with self.subTest(role=role), self.assertRaises(PermissionError):
                self.check(dict(self.identity, Arn=self.prefix + role + "/offline-check"))

    def test_claim_must_match_actual(self):
        for role in ("AccountFullAccessRole", "Other", None, "", "SentinelBI-Classifier "):
            with self.subTest(role=role), self.assertRaises(PermissionError):
                self.check(self.identity, role=role)

    def test_non_sts_and_malformed(self):
        for arn in (None, "", 42, "arn:aws:iam::402954121682:root",
                    "arn:aws:iam::402954121682:user/SentinelBI-Classifier",
                    "arn:aws:iam::402954121682:role/SentinelBI-Classifier",
                    self.arn.replace(":aws:", ":aws-cn:"), self.arn.replace(":sts:", ":iam:"),
                    self.arn.replace("sts::", "sts:us-east-2:"),
                    self.arn.replace("402954121682", "000000000000"),
                    self.arn.replace("assumed-role/", "federated-user/"),
                    self.arn.rsplit("/", 1)[0], self.arn + "/extra", " " + self.arn,
                    self.arn + "\n", self.arn.replace("offline-check", ""),
                    self.arn.replace("offline-check", "x"*65), self.arn.replace("offline-check", "a b")):
            with self.subTest(arn=arn), self.assertRaises(PermissionError):
                self.check({"Account":cv.APPROVED_ACCOUNT, "Arn":arn})

    def test_missing_or_inconsistent_identity(self):
        for response in (None, [], {}, {"Account": cv.APPROVED_ACCOUNT}, {"Arn": self.arn},
                         dict(self.identity, Account="000000000000"),
                         dict(self.identity, UserId="AROAEXAMPLE1234567890:other"),
                         dict(self.identity, UserId=None)):
            with self.subTest(response=response), self.assertRaises(PermissionError):
                self.check(response)

    def test_no_credential_or_region_fallback(self):
        for value in (False, None, "false", 1):
            with self.assertRaises(PermissionError):
                self.check(self.identity, present=value)
            with self.assertRaises(PermissionError):
                cv.no_fallback(value)
        with self.assertRaises(PermissionError):
            self.check(self.identity, region="us-east-1")


class OperatorTrustTests(unittest.TestCase):
    def setUp(self):
        self.policy = json.loads(IAM.read_bytes())["classifier"]["trust_policy"]
        self.stmt = self.policy["Statement"][0]

    def test_operator_separated_from_execution(self):
        self.assertTrue(cv.validate_operator_trust(self.policy))
        identity = dict(Account=cv.APPROVED_ACCOUNT, Arn=cv.APPROVED_OPERATOR_ARN)
        self.assertTrue(cv.validate_operator_identity(identity, cv.APPROVED_REGION, True))
        with self.assertRaises(PermissionError):
            cv.validate_identity(identity, cv.APPROVED_REGION, cv.APPROVED_ROLE, True)
        for region, present in (("us-east-1", True), (cv.APPROVED_REGION, False)):
            with self.assertRaises(PermissionError):
                cv.validate_operator_identity(identity, region, present)

    def test_exact_principal_required(self):
        for principal in ("arn:aws:iam::402954121682:root", "*",
                          "arn:aws:iam::402954121682:role/SentinelBI-Operator",
                          "arn:aws:sts::402954121682:assumed-role/AccountFullAccessRole/test",
                          cv.APPROVED_OPERATOR_ARN + "Other"):
            self.stmt["Principal"]["AWS"] = principal
            with self.assertRaises(PermissionError):
                cv.validate_operator_trust(self.policy)
            with self.assertRaises(PermissionError):
                cv.validate_operator_identity(dict(Account=cv.APPROVED_ACCOUNT, Arn=principal),
                                              cv.APPROVED_REGION, True)
        self.stmt["Principal"]["AWS"] = cv.APPROVED_OPERATOR_ARN
        self.policy["Statement"].append({"Effect":"Allow", "Principal":"*"})
        with self.assertRaises(PermissionError):
            cv.validate_operator_trust(self.policy)

    def test_conditions_cannot_be_relaxed(self):
        for group in self.stmt["Condition"].values():
            for key in list(group):
                with patch.dict(group, {key: "false"}):
                    with self.assertRaises(PermissionError):
                        cv.validate_operator_trust(self.policy)

    def test_model_scope(self):
        classifier = json.loads(IAM.read_bytes())["classifier"]
        allow, = classifier["proposed_activation"]["Statement"]
        self.assertEqual(allow, classifier["permission_boundary"]["Statement"][0])
        self.assertEqual(allow["Action"], "bedrock:InvokeModel")
        self.assertEqual(allow["Resource"], "arn:aws:bedrock:us-east-2::foundation-model/amazon.nova-lite-v1:0")
        self.assertEqual(allow["Condition"], {"StringEquals": {"aws:RequestedRegion":"us-east-2"},
                                              "Bool": {"aws:SecureTransport":"true"}})


class ExperimentTests(unittest.TestCase):
    def test_combined_ceiling(self):
        import aws_offline as a
        from dataclasses import replace
        plan = a.NovaPlan(a.ACCOUNT, a.REGION, enabled=True, input_limit=1,
                          output_limit=1, input_nano=2500000, output_nano=2500000,
                          retries=0, budget_nano=10000000)
        self.assertEqual(a.experiment_maximum([plan]*5, 0), 25000000)
        for plans, prior in (([plan]*10, 1), ([plan]*11, 0), ([plan], None),
                             ([plan], -1), ([plan], True), ([], 0),
                             ([replace(plan, input_nano=0)], 0)):
            with self.assertRaises(ValueError):
                a.experiment_maximum(plans, prior)
        with self.assertRaises(PermissionError):
            a.experiment_maximum([replace(plan, model="other")], 0)


if __name__ == "__main__":
    unittest.main()
