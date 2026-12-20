from dataclasses import dataclass


@dataclass(frozen=True)
class Page:
    records: list[str]
    next_cursor: str | None
