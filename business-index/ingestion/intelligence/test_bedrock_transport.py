import json
import os
from pathlib import Path
import subprocess
import unittest
from unittest.mock import patch

import bedrock_transport as bt
import test_bedrock_control as fixtures


class TransportTests(unittest.TestCase):
    def setUp(self):
        fixtures.ControlTests.setUp(self)
        self.session = dict(AccessKeyId="test-id", SecretAccessKey="test-secret",
                            SessionToken="test-token")
        self.opts.pop("classifier")
        self.args = (self.plan, self.s, self.r, "one", self.db, self.src)

    def invoke(self):
        return bt.invoke(*self.args, session=self.session, **self.opts)

    def test_disabled_at_entry_and_process(self):
        with patch.dict(os.environ, {"AWS_ENABLED":"true", "SENTINEL_BI_LIVE":"1"}):
            for call in (self.invoke, lambda: bt._execute([], {}),
                         lambda: bt._Converse({}).converse()):
                with self.assertRaisesRegex(PermissionError, "disabled"):
                    call()
        self.assertEqual(self.s.totals()["committed_nano"], 0)

    def test_no_ambient_credentials(self):
        with patch.dict(os.environ, {"AWS_PROFILE":"admin", "AWS_ENDPOINT_URL":"bad",
                                     "HTTPS_PROXY":"bad", "AWS_MAX_ATTEMPTS":"99"}):
            env = bt._environment(self.session)
            for key in ("AWS_PROFILE", "AWS_ENDPOINT_URL", "HTTPS_PROXY"):
                self.assertNotIn(key, env)
            self.assertEqual(env["AWS_MAX_ATTEMPTS"], "1")
            self.assertEqual(env["AWS_SHARED_CREDENTIALS_FILE"], os.devnull)
            for key in self.session:
                with self.assertRaises(PermissionError):
                    bt._environment(self.session | {key:""})

    def simulate(self, runner):
        # Replace process creation before bypassing the release gate, even in tests.
        with (patch.object(bt.subprocess, "run", side_effect=runner),
              patch.object(bt, "_require_release"), patch.object(bt, "check_release")):
            return self.invoke()

    @staticmethod
    def result(data):
        return subprocess.CompletedProcess([], 0, data.encode(), b"")

    def identity(self):
        return self.result(json.dumps(dict(Account="402954121682",
            Arn="arn:aws:sts::402954121682:assumed-role/SentinelBI-Classifier/verified")))

    def test_wrong_session_stops_before_reservation(self):
        wrong = self.result(json.dumps(self.opts["operator"]))
        with self.assertRaises(PermissionError):
            self.simulate([wrong])
        self.assertEqual(self.s.totals()["committed_nano"], 0)

    def test_request_contract(self):
        calls = []
        paths = []
        def runner(cmd, **opts):
            calls.append(cmd[2])
            self.assertFalse(opts["shell"])
            self.assertEqual(opts["env"]["AWS_MAX_ATTEMPTS"], "1")
            self.assertTrue(Path(opts["env"]["USERPROFILE"]).is_dir())
            self.assertEqual(cmd[cmd.index("--endpoint-url")+1],
                             f"https://{cmd[1]}.us-east-2.amazonaws.com")
            for value in self.session.values():
                self.assertNotIn(value, str(cmd))
            if cmd[1] == "sts":
                return self.identity()
            self.assertEqual(self.s.totals()["pending"], 1)
            path = Path(cmd[-1].removeprefix("file://"))
            paths.append(path)
            self.assertEqual(json.loads(path.read_bytes()), self.p["request"])
            return self.result(fixtures.reply())
        self.assertEqual(self.simulate(runner), "valid")
        self.assertEqual(calls, ["get-caller-identity", "converse"])
        self.assertFalse(paths[0].exists())
        self.assertEqual(self.s.totals()["pending"], 0)

    def test_timeout_retains_hold(self):
        with self.assertRaisesRegex(RuntimeError, "interrupted"):
            self.simulate([self.identity(), subprocess.TimeoutExpired("redact", 75)])
        self.assertEqual(self.s.totals()["pending"], 1)

    def test_duplicate_response_key(self):
        with self.assertRaisesRegex(RuntimeError, "invalid AWS response"):
            self.simulate([self.identity(), self.result('{"a":1,"a":2}')])
        self.assertEqual(self.s.totals()["pending"], 1)

    def test_no_raw_errors_or_retries(self):
        with self.assertRaisesRegex(RuntimeError, "^AWS transport failed$"):
            self.simulate([self.identity(), subprocess.CompletedProcess([], 1, b"", b"private")])
        self.assertEqual(self.s.totals()["pending"], 1)

