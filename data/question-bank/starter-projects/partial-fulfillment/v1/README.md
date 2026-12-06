# Add Partial Order Fulfillment

The fulfillment service can currently ship a line only when the full quantity is in stock. Introduce an opt-in partial fulfillment mode. If an order requests five blue mugs and stock has two, reserve those two and report three backordered.

- Extend `Inventory` with `reserve_up_to(sku, quantity)`. Return the actual reservation, including zero for an unknown SKU. Stock must stay non-negative.
- Use that operation for `fulfill_order(..., allow_partial=True)` and give each receipt line a `backordered` quantity. Keep results in input order and use the stock left over after each reservation.
- Keep the default strict mode. Its fulfilled lines have zero backordered, and shortage raises `InsufficientStock` before deducting units for that line.

Order quantities are positive integers. Run `python3 -m unittest discover -s tests -v` from this directory. The starter fails the partial fulfillment tests.
