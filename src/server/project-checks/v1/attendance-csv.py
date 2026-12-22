import unittest

from attendance.report import attendance_summary
from attendance.roster import parse_roster


class AuthorChecks(unittest.TestCase):
    def test_contract(self):
        text = 'attendee_id,team\n 7 ," Arts, Media "\n8,"A ""team""\nWest"\n\n'
        self.assertEqual(parse_roster(text), [("7", "Arts, Media"), ("8", 'A "team"\nWest')])

    def test_edges(self):
        text = 'attendee_id,team\n5,Blue\n,Blue\n5,"Red, Green"\n6,"Red, Green"\n5,  \n'
        self.assertEqual(attendance_summary(text), {"Red, Green": 2})
        self.assertEqual(parse_roster("attendee_id,team\n"), [])
