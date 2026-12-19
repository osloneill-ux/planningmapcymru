"""Run with: python3 -m unittest discover tests"""
import json, os, sys, unittest
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import build_pages as b

SCRIPT = '<script src="/support.js" defer></script>'
F = {"properties": {"id": 1, "name": "Powys/1", "ref": "1", "desc": "Shed", "type": "Full", "state": "Permitted", "open": 0,
                    "start": "2026-12-01", "url": "https://council.example/1", "page": "powys/applications/1"}}


class SupportLinks(unittest.TestCase):
    def test_council_links_are_marked_in_both_languages(self):
        for lang in ("en", "cy"):
            self.assertIn('<a data-council-link="powys/applications/1" href="https://council.example/1"', b.app_item(lang, F))

    def test_an_application_without_a_page_uses_its_name(self):
        f = {"properties": {**F["properties"], "page": ""}}
        self.assertIn('data-council-link="Powys/1"', b.app_item("en", f))

    def test_pages_load_the_script_once(self):
        self.assertEqual(b.foot("en").count(SCRIPT), 1)
        # The Worker adds it to application pages itself.
        self.assertNotIn(SCRIPT, json.loads(b.tpl_json())["en"]["foot"])


if __name__ == "__main__":
    unittest.main()
