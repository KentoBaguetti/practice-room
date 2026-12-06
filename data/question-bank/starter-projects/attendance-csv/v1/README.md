# Fix the Attendance CSV Import

An attendance export contains two columns, `attendee_id` and `team`, with a header on the first row. The importer currently breaks when a quoted team contains a comma or line break. Fix `attendance/roster.py` and add a regression test for a team containing an escaped quote such as `"Team ""Blue"""`.

Trim whitespace at the edges of each field, preserve the content inside it, and skip blank records and records with either field empty. The attendance report should count each attendee once using their last valid record. Assume the CSV input is well-formed.

Run `python3 -m unittest discover -s tests -v` from this directory. The starter fails when a quoted field spans a line break or contains a comma.
