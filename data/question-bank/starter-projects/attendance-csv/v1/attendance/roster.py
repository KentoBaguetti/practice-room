def parse_roster(text: str) -> list[tuple[str, str]]:
    records = []
    for line in text.splitlines()[1:]:
        if not line.strip():
            continue
        attendee_id, team = (field.strip() for field in line.split(","))
        if attendee_id and team:
            records.append((attendee_id, team))
    return records
