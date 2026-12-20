import unittest
from copy import deepcopy

from exports.collector import collect_records
from exports.feed import Page


class ExportTests(unittest.TestCase):
    def check_feed(self, pages, expected):
        original = deepcopy(pages)
        requests = []

        def fetch(cursor):
            self.assertNotIn(cursor, requests, "Cursor already requested")
            requests.append(cursor)
            return pages[cursor]

        self.assertEqual(collect_records(fetch), expected)
        self.assertEqual(requests, list(pages))
        self.assertEqual(pages, original)

    def test_preserves_order_and_duplicates(self):
        self.check_feed({
            None: Page(["z", "a"], "more"),
            "more": Page(["a", "b"], None),
        }, ["z", "a", "a", "b"])

    def test_empty_terminal_page(self):
        self.check_feed({None: Page([], None)}, [])

    def test_continues_through_filtered_pages(self):
        self.check_feed({
            None: Page(["a"], "first"),
            "first": Page([], "second"),
            "second": Page([], "last"),
            "last": Page(["b"], None),
        }, ["a", "b"])

    def test_empty_string_is_a_cursor(self):
        self.check_feed({None: Page(["a"], ""), "": Page(["b"], None)}, ["a", "b"])

    def test_stops_before_repeating_a_cursor(self):
        self.check_feed({
            None: Page(["a"], "x"),
            "x": Page(["b"], "y"),
            "y": Page(["c"], "x"),
        }, ["a", "b", "c"])

    def test_fetch_errors_propagate(self):
        def unavailable(cursor):
            raise ConnectionError("offline")

        with self.assertRaisesRegex(ConnectionError, "offline"):
            collect_records(unavailable)
