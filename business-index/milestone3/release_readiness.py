"""Read-only PR-3 release readiness assessment; never deploys or changes records."""
import argparse
import json
from pathlib import Path
import xml.etree.ElementTree as ET

def inspect(repo, candidate):
    index = candidate / "business-index"
    findings = []
    def gate(name, passed, detail):
        findings.append({"gate": name, "passed": bool(passed), "detail": detail})
    gate("candidate", (index / "index.html").is_file() and (index / "sitemap.xml").is_file(),
         "Candidate index and sitemap must exist")
    robots = (candidate / "robots.txt")
    gate("robots", robots.is_file(), "Dedicated candidate robots file")
    if robots.is_file():
        text = robots.read_text(encoding="utf-8")
        gate("robots-sitemap", "/business-index/sitemap.xml" in text, "Robots sitemap references directory")
    cloudflare = repo / "business-index/milestone3/cloudflare/prepare.py"
    content = cloudflare.read_text(encoding="utf-8") if cloudflare.exists() else ""
    gate("hosting-adapter-exists", bool(content), "Cloudflare packaging adapter present")
    gate("hosting-profile-count", "expected_profiles=3265" in content and "(3265, 16512)" in content,
         "Explicit 16,512 cohort opt-in supported; legacy 3,265 default retained")
    gate("rights-authorization", False,
         "Source redistribution and founder publication approvals must be verified independently")
    gate("production-cutover-authorization", False, "Production cutover not authorized by this assessment")
    return {"pr": 3, "candidate": str(candidate), "gates": findings,
            "technical_ready": all(x["passed"] for x in findings if x["gate"] not in ("rights-authorization", "production-cutover-authorization")),
            "public_release_authorized": False}

if __name__ == "__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("repo",type=Path)
    cli.add_argument("candidate",type=Path)
    args=cli.parse_args()
    print(json.dumps(inspect(args.repo,args.candidate),indent=2))
