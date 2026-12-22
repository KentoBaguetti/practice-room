import unittest

from exports.collector import collect_records
from exports.feed import Page


class AuthorChecks(unittest.TestCase):
    def test_contract(self):
        pages = {None: Page([], ""), "": Page(["x", "x"], "end"), "end": Page(["y"], "")}
        seen = []

        def fetch(cursor):
            self.assertNotIn(cursor, seen)
            seen.append(cursor)
            return pages[cursor]

        self.assertEqual(collect_records(fetch), ["x", "x", "y"])
        self.assertEqual(seen, [None, "", "end"])
        self.assertEqual(pages[""].records, ["x", "x"])

    def test_edges(self):
        self.assertEqual(collect_records(lambda cursor: Page(["last"], None)), ["last"])

        def unavailable(cursor):
            if cursor is None:
                return Page([], "offline")
            raise ConnectionError()

        with self.assertRaises(ConnectionError):
            collect_records(unavailable)
