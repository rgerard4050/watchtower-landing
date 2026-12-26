"""Disabled Windows AWS CLI transport. No credential discovery or live switch."""
import json
import os
from pathlib import Path
import subprocess
import tempfile

from aws_offline import REGION, NovaPlan
from bedrock_control import _dispatch
from pilot_continuity import check_release
from classification_review import unique
from credential_validation import (APPROVED_ROLE, validate_identity,
                                   validate_operator_identity, validate_operator_trust)

CLI = r"C:\Program Files\Amazon\AWSCLIV2\aws.exe"


def _require_release():
    # Deliberately no runtime override. Replace only under separate authorization.
    raise PermissionError("live AWS execution disabled")


def _environment(session):
    env = {k: os.environ[k] for k in ("SystemRoot", "TEMP", "TMP") if k in os.environ}
    for field, key in (("AccessKeyId", "AWS_ACCESS_KEY_ID"),
                       ("SecretAccessKey", "AWS_SECRET_ACCESS_KEY"),
                       ("SessionToken", "AWS_SESSION_TOKEN")):
        if type(session) is not dict or type(session.get(field)) is not str or not session[field].strip():
            raise PermissionError("explicit temporary session required")
        env[key] = session[field]
    env.update(AWS_CONFIG_FILE=os.devnull, AWS_SHARED_CREDENTIALS_FILE=os.devnull,
               AWS_EC2_METADATA_DISABLED="true", AWS_MAX_ATTEMPTS="1",
               AWS_RETRY_MODE="standard", AWS_CLI_AUTO_PROMPT="off",
               AWS_IGNORE_CONFIGURED_ENDPOINT_URLS="true", AWS_CLI_FILE_ENCODING="UTF-8")
    return env


def _command(service, operation, path=None):
    if (service, operation) not in (("sts", "get-caller-identity"),
                                     ("bedrock-runtime", "converse")):
        raise PermissionError("unsupported operation")
    args = [CLI, service, operation, "--region", REGION, "--endpoint-url",
            f"https://{service}.{REGION}.amazonaws.com", "--output", "json",
            "--no-cli-pager", "--cli-connect-timeout", "5", "--cli-read-timeout", "60"]
    if path is not None:
        args.extend(["--cli-input-json", "file://" + str(path)])
    return args


def _execute(args, env):
    _require_release()
    try:
        with tempfile.TemporaryDirectory() as home:
            isolated = dict(env, USERPROFILE=home, HOME=home, AWS_CLI_TELEMETRY_ENABLED="false")
            result = subprocess.run(args, env=isolated, stdin=subprocess.DEVNULL, capture_output=True,
                                    timeout=75, check=False, shell=False)
    except (OSError, subprocess.TimeoutExpired):
        raise RuntimeError("AWS transport interrupted") from None
    if result.returncode or len(result.stdout) > 262144:
        raise RuntimeError("AWS transport failed")
    try:
        return json.loads(result.stdout, object_pairs_hook=unique)
    except (ValueError, RecursionError):
        raise RuntimeError("invalid AWS response") from None


class _Converse:
    def __init__(self, env):
        self.env = env

    def converse(self, **request):
        _require_release()
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "request.json"
            path.write_text(json.dumps(request, allow_nan=False), encoding="utf-8")
            return _execute(_command("bedrock-runtime", "converse", path), self.env)


def invoke(plan, spending, review, batch, snapshot, sources, *, session, operator,
           trust, approved_binding, retrieval_nano):
    """Consume only a temporary classifier session from a supervised MFA exchange."""
    _require_release()
    check_release(spending, batch, plan, approved_binding)
    if type(plan) is not NovaPlan:
        raise PermissionError("invalid plan or ledger")
    validate_operator_identity(operator, plan.region, True)
    validate_operator_trust(trust)
    if type(retrieval_nano) is not int or retrieval_nano != 0:
        raise ValueError("local inputs only")
    prepared = plan.prepare(sources, review.labels)
    if prepared["binding"] != approved_binding or next(review.events(batch), None) is not None:
        raise PermissionError("unapproved or duplicate batch")
    env = _environment(session)
    identity = _execute(_command("sts", "get-caller-identity"), env)
    validate_identity(identity, plan.region, APPROVED_ROLE, True)
    return _dispatch(plan, spending, review, batch, snapshot, sources, _Converse(env), prepared)

