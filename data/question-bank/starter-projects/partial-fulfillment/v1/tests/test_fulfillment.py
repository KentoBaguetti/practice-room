import unittest

from orders.fulfillment import Fulfillment, fulfill_order
from orders.inventory import InsufficientStock, Inventory


class InventoryTests(unittest.TestCase):
    def test_reserve_up_to_uses_remaining_stock(self):
        inventory = Inventory({"mug": 3})
        self.assertEqual(inventory.reserve_up_to("mug", 2), 2)
        self.assertEqual(inventory.reserve_up_to("mug", 2), 1)
        self.assertEqual(inventory.reserve_up_to("unknown", 2), 0)
        self.assertEqual(inventory.available("mug"), 0)


class FulfillmentTests(unittest.TestCase):
    def test_strict_mode_reserves_the_full_quantity(self):
        inventory = Inventory({"mug": 3})
        self.assertEqual(fulfill_order([("mug", 2)], inventory), [Fulfillment("mug", 2, 0)])
        self.assertEqual(inventory.available("mug"), 1)

    def test_strict_mode_leaves_stock_when_a_line_is_short(self):
        inventory = Inventory({"mug": 2})
        with self.assertRaises(InsufficientStock):
            fulfill_order([("mug", 3)], inventory)
        self.assertEqual(inventory.available("mug"), 2)

    def test_partial_mode_reports_shortages_in_input_order(self):
        inventory = Inventory({"mug": 3, "plate": 1})
        lines = [("mug", 2), ("plate", 1), ("mug", 3), ("unknown", 4)]
        self.assertEqual(
            fulfill_order(lines, inventory, allow_partial=True),
            [
                Fulfillment("mug", 2, 0),
                Fulfillment("plate", 1, 0),
                Fulfillment("mug", 1, 2),
                Fulfillment("unknown", 0, 4),
            ],
        )
        self.assertEqual(inventory.available("mug"), 0)
        self.assertEqual(inventory.available("plate"), 0)
