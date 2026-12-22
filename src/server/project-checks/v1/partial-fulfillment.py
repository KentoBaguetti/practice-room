import unittest

from orders.fulfillment import Fulfillment, fulfill_order
from orders.inventory import InsufficientStock, Inventory


class AuthorChecks(unittest.TestCase):
    def test_contract(self):
        stock = Inventory({"cap": 7})
        self.assertEqual(stock.reserve_up_to("cap", 2), 2)
        self.assertEqual(stock.reserve_up_to("bag", 1), 0)
        lines = [("cap", 1), ("bag", 2), ("cap", 6), ("cap", 1)]
        self.assertEqual(fulfill_order(lines, stock, allow_partial=True), [
            Fulfillment("cap", 1, 0), Fulfillment("bag", 0, 2),
            Fulfillment("cap", 4, 2), Fulfillment("cap", 0, 1),
        ])
        self.assertEqual(stock.available("cap"), 0)

    def test_edges(self):
        stock = Inventory({"pen": 9})
        self.assertEqual(fulfill_order([("pen", 6)], stock), [Fulfillment("pen", 6, 0)])
        with self.assertRaises(InsufficientStock):
            fulfill_order([("pen", 4)], stock)
        self.assertEqual(stock.available("pen"), 3)
