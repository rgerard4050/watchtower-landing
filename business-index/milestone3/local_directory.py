"""Serve the generated directory and keep owner review requests on the local machine."""
import argparse
from html import escape
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import re
import sqlite3
from urllib.parse import parse_qs

EMAIL = re.compile(r"[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+")
PROFILE = re.compile(r"place-[a-z0-9]+(?:-[a-z0-9]+)*")


def record_claim(database, slug, email):
    with sqlite3.connect(database, timeout=5) as db:
        db.execute("""CREATE TABLE IF NOT EXISTS claims (
            business_slug TEXT NOT NULL, claimant_email TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending_review' CHECK (status='pending_review'),
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (business_slug, claimant_email)
        )""")
        db.execute("INSERT OR IGNORE INTO claims(business_slug, claimant_email) VALUES (?,?)",
                   (slug, email.strip().casefold()))


def record_correction(database, slug, email, details):
    with sqlite3.connect(database, timeout=5) as db:
        db.execute("""CREATE TABLE IF NOT EXISTS corrections (
            business_slug TEXT NOT NULL, submitter_email TEXT NOT NULL, details TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending_review' CHECK (status='pending_review'),
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (business_slug, submitter_email, details)
        )""")
        db.execute("INSERT OR IGNORE INTO corrections(business_slug, submitter_email, details) VALUES (?,?,?)",
                   (slug, email.strip().casefold(), details))


class DirectoryHandler(SimpleHTTPRequestHandler):
    def parse_request(self):
        if not super().parse_request():
            return False
        if self.headers.get("Host") != f"127.0.0.1:{self.server.server_port}":
            self.send_error(403)
            return False
        return True

    def end_headers(self):
        self.send_header("X-Robots-Tag", "noindex, nofollow")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "same-origin")
        super().end_headers()

    def list_directory(self, path):
        self.send_error(404)
        return None

    def translate_path(self, path):
        resolved = Path(super().translate_path(path))
        if not resolved.is_file() and not resolved.suffix:
            html = resolved.with_suffix(".html")
            if html.is_file():
                return str(html)
        return str(resolved)

    def do_POST(self):
        if self.path not in {"/business-index/claim", "/business-index/intake"} or self.server.database is None:
            self.send_error(404)
            return
        expected_host = f"127.0.0.1:{self.server.server_port}"
        if self.headers.get("Origin") != f"http://{expected_host}":
            self.send_error(403)
            return
        length = self.headers.get("Content-Length", "")
        if (not length.isdecimal() or len(length) > 4 or not 1 <= int(length) <= 4096
                or self.headers.get_content_type() != "application/x-www-form-urlencoded"):
            self.send_error(400)
            return
        try:
            data = parse_qs(self.rfile.read(int(length)).decode("utf-8"),
                            strict_parsing=True, max_num_fields=4)
            slug, = data["slug"]
            email, = data["email"]
            request, = data.get("request", ["claim"] if self.path.endswith("/claim") else [])
            details, = data.get("details", [""])
            expected = {"slug", "email"} if self.path.endswith("/claim") else {"slug", "email", "request"}
            if request == "correct":
                expected.add("details")
            if (set(data) != expected or request not in {"claim", "correct"}
                    or not PROFILE.fullmatch(slug) or len(slug) > 90
                    or (request == "correct" and not 3 <= len(details.strip()) <= 1000)):
                raise ValueError()
            if len(email) > 254 or any(ord(char) < 32 for char in email) or not EMAIL.fullmatch(email.strip()):
                raise ValueError()
        except (KeyError, ValueError, UnicodeError):
            self.send_error(400)
            return
        file = self.server.site / "business-index" / "profiles" / (slug + ".html")
        if not file.is_file():
            self.send_error(404)
            return
        try:
            if request == "correct":
                record_correction(self.server.database, slug, email, details.strip())
            else:
                record_claim(self.server.database, slug, email)
            heading = "Correction submitted" if request == "correct" else "Ownership review requested"
        except sqlite3.Error:
            self.send_error(503, "The local review queue is unavailable")
            return
        target = f"/business-index/profiles/{slug}.html"
        body = f'''<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Review requested</title>
<main><h1>{heading}</h1><p>Saved in the local review queue.</p>
<p><a href="{escape(target)}">Return to the business profile</a></p></main></html>'''.encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def serve(site, database, port):
    site = site.resolve()
    database = database.resolve() if database else None
    home = "business-index/index.html" if database else "operator.html"
    if not (site / home).is_file() or (database and database.is_relative_to(site)):
        raise ValueError("Use a rendered site and keep the local claims database outside it")
    with ThreadingHTTPServer(("127.0.0.1", port),
                             lambda *args: DirectoryHandler(*args, directory=str(site))) as server:
        server.site = site
        server.database = database
        print(f"http://127.0.0.1:{server.server_port}/{home}", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("site", type=Path)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--claims-db", type=Path)
    mode.add_argument("--founder-read-only", action="store_true")
    parser.add_argument("--port", type=int, default=8774)
    args = parser.parse_args()
    serve(args.site, args.claims_db, args.port)
