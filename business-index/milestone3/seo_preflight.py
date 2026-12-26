"""Read-only SEO release preflight for a rendered Business Index artifact."""
import argparse
import json
from pathlib import Path
import re
from urllib.parse import urlsplit
import xml.etree.ElementTree as ET

def audit(root):
    root = Path(root)
    site = root / "business-index"
    if not site.is_dir():
        site = root
    html_files = sorted(site.rglob("*.html"))
    issues = []
    if not html_files:
        issues.append([str(site), "no-rendered-html-pages"])
    canonical_urls = set()
    indexable = 0
    for path in html_files:
        page = path.read_text(encoding="utf-8")
        relative = str(path.relative_to(site)).replace("\\", "/")
        title = re.search(r"<title>(.*?)</title>", page, re.I | re.S)
        canonical = re.search(r'<link rel="canonical" href="([^"]+)"', page, re.I)
        robots = re.search(r'<meta name="robots" content="([^"]+)"', page, re.I)
        description = re.search(r'<meta name="description" content="([^"]+)"', page, re.I)
        if not title or not title.group(1).strip(): issues.append([relative, "missing-title"])
        if not description or not description.group(1).strip(): issues.append([relative, "missing-description"])
        if not canonical: issues.append([relative, "missing-canonical"])
        elif not urlsplit(canonical.group(1)).scheme == "https": issues.append([relative, "non-https-canonical"])
        elif canonical.group(1) in canonical_urls: issues.append([relative, "duplicate-canonical"])
        else: canonical_urls.add(canonical.group(1))
        if not robots: issues.append([relative, "missing-robots"])
        elif "noindex" not in robots.group(1).lower(): indexable += 1
        if 'application/ld+json' not in page: issues.append([relative, "missing-jsonld"])
    sitemap = root / "sitemap.xml"
    if not sitemap.exists(): sitemap = site / "sitemap.xml"
    urls = []
    if sitemap.exists():
        try:
            tree = ET.parse(sitemap)
            if tree.getroot().tag.endswith('sitemapindex'):
                for element in tree.getroot():
                    loc = next((node.text for node in element if node.tag.endswith('}loc')), None)
                    if not loc: continue
                    filename = urlsplit(loc).path.rsplit('/', 1)[-1]
                    child = sitemap.parent / 'sitemaps' / filename
                    if not child.is_file():
                        issues.append(['sitemap.xml', 'missing-child-sitemap:' + filename])
                        continue
                    urls.extend(node.text for node in ET.parse(child).iter() if node.tag.endswith('}loc') and node.text)
            else:
                urls = [e.text for e in tree.iter() if e.tag.endswith('}loc') and e.text]
        except ET.ParseError: issues.append(['sitemap.xml', 'invalid-xml'])
    else: issues.append(["sitemap.xml", "missing-sitemap"])
    if indexable and not urls: issues.append(["sitemap.xml", "indexable-pages-without-sitemap"])
    if indexable:
        for url in urls:
            if url not in canonical_urls: issues.append(["sitemap.xml", "unmatched-sitemap-url:" + url])
    return {"pages": len(html_files), "indexable_pages": indexable,
            "sitemap_urls": len(urls), "issues": issues, "pass": not issues}

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("artifact", type=Path)
    args = parser.parse_args()
    result = audit(args.artifact)
    print(json.dumps(result, indent=2))
    raise SystemExit(0 if result["pass"] else 1)
