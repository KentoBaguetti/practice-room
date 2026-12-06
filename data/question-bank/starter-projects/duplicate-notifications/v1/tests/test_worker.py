import unittest

from notifications.delivery import Delivery
from notifications.worker import handle_job


class WorkerTests(unittest.TestCase):
    def setUp(self):
        self.delivery = Delivery()
        self.job = {
            "job_id": "job-1",
            "recipient": "reader@example.test",
            "message": "Your report is ready",
        }

    def test_retried_job_sends_once(self):
        handle_job(self.job, self.delivery)
        handle_job(dict(self.job), self.delivery)
        self.assertEqual(len(self.delivery.sent), 1)

    def test_distinct_jobs_for_same_recipient_both_send(self):
        handle_job(self.job, self.delivery)
        handle_job({**self.job, "job_id": "job-2"}, self.delivery)
        self.assertEqual([job_id for job_id, _, _ in self.delivery.sent], ["job-1", "job-2"])
