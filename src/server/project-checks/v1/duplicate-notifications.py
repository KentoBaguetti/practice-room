import unittest

from notifications.delivery import Delivery
from notifications.worker import handle_job


class AuthorChecks(unittest.TestCase):
    def test_contract(self):
        delivery = Delivery()
        job = {"job_id": "b17", "recipient": "staff", "message": "ready"}
        for key in ("b17", "b18", "b17", "b19", "b18"):
            handle_job({**job, "job_id": key}, delivery)
        self.assertEqual(delivery.sent, [(key, "staff", "ready") for key in ("b17", "b18", "b19")])

    def test_edges(self):
        for delivery in (Delivery(), Delivery()):
            job = {"job_id": "reminder", "recipient": "team", "message": "review"}
            handle_job(job.copy(), delivery)
            handle_job({**job, "message": "retry"}, delivery)
            self.assertEqual(delivery.sent, [("reminder", "team", "review")])
