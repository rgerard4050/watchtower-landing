"""Targeted regression: dashboard authorization and icacls failure handling."""
import io
import json
import unittest
from unittest.mock import patch, MagicMock
import dashboard


class HeaderBag:
    def __init__(self, d):
        self._d = dict(d)

    def get(self, k, default=None):
        return self._d.get(k, default)

    def get_content_type(self):
        return self._d.get('Content-Type', 'application/json')


class FakeHandler:
    def __init__(self, path, headers, body=b''):
        self.path = path
        self.command = 'POST'
        self.headers = HeaderBag(headers)
        self.rfile = io.BytesIO(body)
        self.wfile = io.BytesIO()
        self.sent = []

    def send_response(self, status):
        self.sent.append(('status', status))

    def send_header(self, k, v):
        self.sent.append(('header', k, v))

    def end_headers(self):
        self.sent.append(('end_headers', None))

    def send(self, status, b, typ='text/plain'):
        self.sent.append(('send', status, b, typ))


def make_console(path='/review', headers=None, body=b'{}'):
    if headers is None:
        headers = {'Host': dashboard.HOST, 'Origin': 'http://' + dashboard.HOST}
    h = FakeHandler(path, headers, body)
    console = object.__new__(dashboard.Console)
    console.path = h.path
    console.command = h.command
    console.headers = h.headers
    console.rfile = h.rfile
    console.wfile = h.wfile
    console.sent = h.sent
    console.send_response = h.send_response
    console.send_header = h.send_header
    console.end_headers = h.end_headers
    console.send = h.send
    return console


class DashboardAuthTests(unittest.TestCase):
    def test_post_host_mismatch_forbidden(self):
        c = make_console(headers={'Host': 'evil.example', 'Origin': 'http://evil.example'})
        dashboard.Console.do_POST(c)
        statuses = [status for k, status, *rest in c.sent if k == 'send']
        self.assertIn(403, statuses)

    def test_post_origin_mismatch_forbidden(self):
        c = make_console(headers={'Host': dashboard.HOST, 'Origin': 'http://other.example'})
        dashboard.Console.do_POST(c)
        statuses = [status for k, status, *rest in c.sent if k == 'send']
        self.assertIn(403, statuses)

    def test_post_unauthorized(self):
        c = make_console(body=b'{"action":"flag","a":"x","b":"y","version":0,"confirmed":true}')
        dashboard.Console.do_POST(c)
        statuses = [status for k, status, *rest in c.sent if k == 'send']
        self.assertIn(401, statuses)

    def test_post_wrong_path_not_found(self):
        headers = {'Host': dashboard.HOST, 'Origin': 'http://' + dashboard.HOST,
                   'Authorization': 'Bearer ' + dashboard.token()}
        c = make_console(path='/other', headers=headers)
        dashboard.Console.do_POST(c)
        statuses = [status for k, status, *rest in c.sent if k == 'send']
        self.assertIn(404, statuses)

    def test_icacls_failure_raises(self):
        with patch('subprocess.run', side_effect=Exception('icacls failed')):
            with self.assertRaises(Exception):
                dashboard.Console.token()


if __name__ == '__main__':
    unittest.main()
