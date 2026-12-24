"""Run with: python3 -m unittest discover tests"""
import json, os, sys, unittest
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import build_pages as b

SCRIPT = '<script src="/support.js" defer></script>'
F = {"properties": {"id": 1, "name": "Powys/1", "ref": "1", "desc": "Shed", "type": "Full", "state": "Permitted", "open": 0,
                    "start": "2026-12-01", "url": "https://council.example/1", "page": "powys/applications/1"}}


def app(**changes):
    return {"properties": {**F["properties"], **changes}}


class SupportLinks(unittest.TestCase):
    def test_council_links_are_marked_in_both_languages(self):
        for lang in ("en", "cy"):
            self.assertIn('<a data-council-link="powys/applications/1" href="https://council.example/1"', b.app_item(lang, app(open=1)))

    def test_an_application_without_a_page_uses_its_name(self):
        for is_open in (0, 1):
            self.assertIn('data-council-link="Powys/1"', b.app_item("en", app(page="", open=is_open)))

    def test_pages_load_the_script_once(self):
        self.assertEqual(b.foot("en").count(SCRIPT), 1)
        # The Worker adds it to application pages itself.
        self.assertNotIn(SCRIPT, json.loads(b.tpl_json())["en"]["foot"])


class ListItems(unittest.TestCase):
    def test_an_open_application_carries_its_closing_date_for_closed_js(self):
        item = b.app_item("en", app(open=1, close="2026-12-31"))
        self.assertIn('data-close="2026-12-31"', item)
        self.assertIn('class="closes"', item)
        self.assertIn('class="tag notice"', item)
        self.assertIn('data-closed="Comments closed"', b.app_list("en", []))

    def test_one_that_is_not_open_is_a_short_row_linked_to_its_page(self):
        item = b.app_item("cy", app(desc="50% <b>"))
        self.assertIn('class="app line"', item)
        self.assertIn('href="/cy/powys/applications/1">50% &lt;b&gt;</a>', item)
        self.assertNotIn("data-close", item)

    def test_large_counts_have_separators(self):
        self.assertEqual(b.n_apps(1234, "en"), "1,234 applications")


if __name__ == "__main__":
    unittest.main()
