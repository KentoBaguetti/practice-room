from collections import Counter

from attendance.roster import parse_roster


def attendance_summary(text: str) -> dict[str, int]:
    teams_by_attendee = dict(parse_roster(text))
    return dict(Counter(teams_by_attendee.values()))
