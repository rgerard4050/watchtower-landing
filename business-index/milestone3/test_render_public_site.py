import json
from pathlib import Path
import re
import tempfile
import unittest

from render_public_site import render


class PublicSiteRendererTest(unittest.TestCase):
    def fixture(self, state="draft", robots=""):
        return {"project": "private-project", "review_results": [{"rationale": "private rationale"}], "profiles": [
            {"slug": "alpha-roofing", "display_name": "Alpha Roofing", "city": "Ocala",
             "publication_state": state, "registration_id": "P12345678900",
             "registry_url": "https://search.sunbiz.org/example", "verification_state": "verified",
             "private_note": "do not publish", "robots": robots},
            {"slug": "beta-recovery", "display_name": "Beta Recovery", "city": "Dunnellon",
             "publication_state": state, "registration_id": "L12345678901",
             "registry_url": "https://search.sunbiz.org/example-two", "verification_state": "verified",
             "robots": robots},
        ]}

    def test_staging_projection_is_searchable_mobile_and_noindex(self):
        with tempfile.TemporaryDirectory() as work:
            destination = Path(work)
            result = render(self.fixture(), destination, mode="staging")
            self.assertEqual(result["profiles"], 2)
            pages = list(destination.rglob("*.html"))
            self.assertEqual(len(pages), 4)
            combined = "\n".join(path.read_text(encoding="utf-8") for path in pages)
            for private in ("private-project", "private rationale", "private_note", "review_results", "supabase", "cron"):
                self.assertNotIn(private, combined.lower())
            index = (destination / "business-index" / "index.html").read_text(encoding="utf-8")
            self.assertIn('name="viewport"', index)
            self.assertIn('color-scheme:dark', index)
            self.assertTrue((destination / "business-index" / "assets" / "sentinel-logo.png").is_file())
            self.assertIn('type="search"', index)
            self.assertIn('href="/business-index/profiles/alpha-roofing"', index)
            self.assertIn("URLSearchParams", index)
            self.assertIn("@media(max-width:38rem)", index)
            self.assertIn('content="noindex,nofollow"', index)
            self.assertIn('type="application/ld+json"', index)
            blocks = re.findall(r'<script type="application/ld\+json">(.*?)</script>', index)
            self.assertEqual(len(blocks), 1)
            structured = json.loads(blocks[0])
            self.assertEqual([item["@type"] for item in structured], ["WebSite", "ItemList"])
            self.assertEqual(structured[1]["numberOfItems"], 2)
            sitemap = (destination / "sitemap.xml").read_text(encoding="utf-8")
            self.assertEqual(sitemap.count("<url>"), 3)
            self.assertNotIn("private", sitemap)
            self.assertIn("Disallow: /", (destination / "robots.txt").read_text(encoding="utf-8"))
            config = json.loads((destination / "vercel.json").read_text(encoding="utf-8"))
            self.assertEqual(config["headers"][0]["headers"][0]["value"], "noindex, nofollow")

    def test_staging_excludes_unverified_rows_from_profiles_search_and_sitemap(self):
        fixture = self.fixture()
        fixture["profiles"].append({
            "slug": "reported-only", "display_name": "Reported Only", "city": "Ocala",
            "publication_state": "draft", "verification_state": "reported",
            "registration_id": None, "registry_url": None,
        })
        with tempfile.TemporaryDirectory() as work:
            destination = Path(work)
            result = render(fixture, destination, mode="staging")
            self.assertEqual(result, {
                "profiles": 2, "excluded_unverified": 1, "mode": "staging",
                "path": str(destination / "business-index"),
            })
            combined = "\n".join(path.read_text(encoding="utf-8") for path in destination.rglob("*") if path.is_file() and path.suffix != ".png")
            self.assertNotIn("Reported Only", combined)
            self.assertNotIn("profiles/reported-only", combined)
            self.assertFalse((destination / "business-index" / "profiles" / "reported-only.html").exists())
            self.assertEqual((destination / "sitemap.xml").read_text(encoding="utf-8").count("<url>"), 3)

    def test_public_mode_refuses_draft_or_noindex_profiles(self):
        with tempfile.TemporaryDirectory() as work:
            with self.assertRaisesRegex(ValueError, "Refusing an indexable build"):
                render(self.fixture(), Path(work), mode="public")
            with self.assertRaisesRegex(ValueError, "Refusing an indexable build"):
                render(self.fixture("published", "noindex,nofollow"), Path(work), mode="public")
            unverified = self.fixture("published")
            unverified["profiles"][0]["verification_state"] = "reported"
            with self.assertRaisesRegex(ValueError, "Refusing an indexable build"):
                render(unverified, Path(work), mode="public")

    def test_public_mode_requires_explicit_public_rows(self):
        with tempfile.TemporaryDirectory() as work:
            destination = Path(work)
            render(self.fixture("published"), destination, mode="public")
            index = (destination / "business-index" / "index.html").read_text(encoding="utf-8")
            self.assertIn('content="index,follow"', index)
            self.assertNotIn("Protected staging", index)
            self.assertIn("Allow: /", (destination / "robots.txt").read_text(encoding="utf-8"))
            with self.assertRaisesRegex(ValueError, "empty directory"):
                render(self.fixture("published"), destination, mode="public")


if __name__ == "__main__":
    unittest.main()
