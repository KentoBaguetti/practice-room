from collections.abc import Iterable
from dataclasses import dataclass

from orders.inventory import Inventory


@dataclass(frozen=True)
class Fulfillment:
    sku: str
    reserved: int
    backordered: int = 0


def fulfill_order(
    lines: Iterable[tuple[str, int]],
    inventory: Inventory,
    *,
    allow_partial: bool = False,
) -> list[Fulfillment]:
    receipt = []
    for sku, quantity in lines:
        inventory.reserve(sku, quantity)
        receipt.append(Fulfillment(sku, reserved=quantity))
    return receipt
