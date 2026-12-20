from collections.abc import Callable

from exports.feed import Page


def collect_records(fetch_page: Callable[[str | None], Page]) -> list[str]:
    records = []
    cursor = None
    while True:
        page = fetch_page(cursor)
        if not page.records:
            break
        records.extend(page.records)
        cursor = page.next_cursor
        if not cursor:
            break
    return records
