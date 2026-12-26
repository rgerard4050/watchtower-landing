"""Offline checks only. Supply identity evidence from a trusted STS response."""
import re

APPROVED_ACCOUNT = "402954121682"
APPROVED_REGION = "us-east-2"
APPROVED_ROLE = "SentinelBI-Classifier"
APPROVED_OPERATOR_ARN = "arn:aws:iam::402954121682:user/SentinelBI-OperatorUser"
_CLASSIFIER = re.compile(
    rf"arn:aws:sts::{APPROVED_ACCOUNT}:assumed-role/{re.escape(APPROVED_ROLE)}/"
    r"(?P<session>[A-Za-z0-9_+=,.@-]{2,64})"
)


def validate_operator_identity(sts_identity, region, creds_present):
    """Check the direct source before AssumeRole. Only STS can enforce MFA."""
    no_fallback(creds_present)
    if (type(sts_identity) is not dict or region != APPROVED_REGION
            or sts_identity.get("Account") != APPROVED_ACCOUNT
            or sts_identity.get("Arn") != APPROVED_OPERATOR_ARN):
        raise PermissionError("unexpected operator")
    return True


def validate_identity(sts_identity, region, role_name, creds_present):
    if creds_present is not True:
        raise PermissionError("missing credentials")
    if type(sts_identity) is not dict or sts_identity.get("Account") != APPROVED_ACCOUNT:
        raise PermissionError("missing identity or wrong account")
    if region != APPROVED_REGION:
        raise PermissionError("wrong region")
    arn = sts_identity.get("Arn")
    actual = _CLASSIFIER.fullmatch(arn) if type(arn) is str else None
    if actual is None or role_name != APPROVED_ROLE:
        raise PermissionError("unapproved or mismatched assumed role")
    if "UserId" in sts_identity:
        user_id = sts_identity["UserId"]
        if (type(user_id) is not str or not re.fullmatch(r"AROA[A-Z0-9]+:[^:]+", user_id)
                or user_id.partition(":")[2] != actual["session"]):
            raise PermissionError("inconsistent STS user ID")
    return True


def validate_operator_trust(policy):
    """Fail closed unless a reviewed pin and the whole sole statement agree."""
    pin = APPROVED_OPERATOR_ARN
    expected = {
        "Version": "2012-10-17",
        "Statement": [{
            "Effect": "Allow",
            "Principal": {"AWS": pin},
            "Action": "sts:AssumeRole",
            "Condition": {
                "StringEquals": {"sts:ExternalId": "sentinel-bi-classifier",
                                 "aws:RequestedRegion": APPROVED_REGION},
                "Bool": {"aws:MultiFactorAuthPresent": "true", "aws:SecureTransport": "true"},
            },
        }],
    }
    if policy != expected:
        raise PermissionError("unsafe or mismatched operator trust")
    return True


def no_fallback(creds_present):
    if creds_present is not True:
        raise PermissionError("no scoped credentials; fallback denied")
    return True
