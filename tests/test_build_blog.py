"""Run with: python3 -m unittest discover tests"""
import json, os, shutil, sys, tempfile, unittest
from pathlib import Path
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import build_blog as b


class Schedule(unittest.TestCase):
    def test_six_first_then_two_a_day_until_none_are_left(self):
        with tempfile.TemporaryDirectory() as tmp:
            src, site = Path(tmp, "blog"), Path(tmp, "site")
            shutil.copytree(b.SRC, src, ignore=shutil.ignore_patterns("published.json"))
            site.mkdir()
            counts = [len(b.main(True, src, site, "2026-12-30T12:00:00Z"))]
            for day in range(1, 19):
                for hour in ("08", "15", "16"):      # the third is a run by hand
                    counts.append(len(b.main(True, src, site, f"2027-01-{day:02}T{hour}:23:00Z")))
            self.assertEqual(counts[:7], [6, 1, 1, 0, 1, 1, 0])
            self.assertEqual(sum(counts), 40)
            self.assertEqual(counts[-3:], [0, 0, 0])
            self.assertEqual(len(list((site / "blog").glob("*.html"))), 40)
            # Rebuilding publishes nothing and changes nothing.
            before = {p: p.read_bytes() for p in site.rglob("*") if p.is_file()}
            self.assertEqual(b.main(False, src, site), [])
            self.assertEqual(before, {p: p.read_bytes() for p in site.rglob("*") if p.is_file()})


class Posts(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.stats = json.loads((b.SRC / "stats.json").read_text(encoding="utf-8"))
        cls.posts = [b.read_post(p, cls.stats) for p in sorted((b.SRC / "posts").glob("*.md"))]

    def test_every_post_is_complete(self):
        self.assertEqual(len({m["slug"] for m in self.posts}), 40)
        for m in self.posts:
            with self.subTest(m["slug"]):
                page = b.post_page(m, self.stats, "2027-01-01", [])
                article = page.split("<article", 1)[1].split("</article>")[0]
                self.assertNotRegex(article, r"[{}]|\[\[|\*\*|\]\(")
                self.assertGreaterEqual(article.count("bar-fill"), 3)
                self.assertTrue((b.SRC / "images" / (m["slug"] + ".png")).exists())
                self.assertLessEqual(len(m["desc"]), 175)

    def test_a_post_that_names_the_practice_says_it_is_connected(self):
        for m in self.posts:
            page = b.post_page(m, self.stats, "2027-01-01", [])
            self.assertEqual("Lle Architects" in m["body"], b.DISCLOSURE in page)
            self.assertLessEqual(m["body"].count("Lle Architects"), 1)
            self.assertNotIn("Lle Architects", m["title"])


if __name__ == "__main__":
    unittest.main()
