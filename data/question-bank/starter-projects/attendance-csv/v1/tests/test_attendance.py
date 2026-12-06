import unittest

from attendance.report import attendance_summary
from attendance.roster import parse_roster


class RosterTests(unittest.TestCase):
    def test_skips_blank_records_and_trims_field_edges(self):
        text = "attendee_id,team\n\n  A1 , Blue \n,Red\nA2,\n"
        self.assertEqual(parse_roster(text), [("A1", "Blue")])

    def test_accepts_a_comma_in_a_quoted_team(self):
        text = 'attendee_id,team\nA1,"Design, Research"\n'
        self.assertEqual(parse_roster(text), [("A1", "Design, Research")])

    def test_accepts_a_line_break_in_a_quoted_team(self):
        text = 'attendee_id,team\nA1,"Design\nResearch"\n'
        self.assertEqual(parse_roster(text), [("A1", "Design\nResearch")])


class AttendanceReportTests(unittest.TestCase):
    def test_counts_each_attendee_for_their_last_valid_team(self):
        text = "attendee_id,team\nA1,Blue\nA2,Blue\nA1,Red\nA2,\n"
        self.assertEqual(attendance_summary(text), {"Blue": 1, "Red": 1})
