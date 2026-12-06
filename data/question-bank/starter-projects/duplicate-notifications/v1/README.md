# Fix Duplicate Notifications

The queue can retry a job. Prevent repeated sends for a job ID during the lifetime of a delivery service. Keep notifications for distinct job IDs, even when the recipient and message match.

From this directory, run the exercise tests with `python3 -m unittest discover -s tests -v`. The retry test starts out failing.

`notifications/worker.py` handles jobs. `notifications/delivery.py` records sends in memory.
