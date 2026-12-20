import unittest
from unittest.mock import Mock

from uploads.client import upload
from uploads.errors import RejectedUpload, TemporaryError


class UploadTests(unittest.TestCase):
    def setUp(self):
        self.waits = []

    def test_returns_a_falsy_success_without_waiting(self):
        send = Mock(return_value=0)
        self.assertEqual(upload(send, sleep=self.waits.append), 0)
        send.assert_called_once_with()
        self.assertEqual(self.waits, [])

    def test_caps_delays_and_waits_between_calls(self):
        attempts = []

        def send():
            attempts.append(sum(self.waits))
            if len(attempts) < 5:
                raise TemporaryError()
            return "receipt"

        result = upload(send, sleep=self.waits.append, max_attempts=5,
                        base_delay=2, max_delay=5)
        self.assertEqual(result, "receipt")
        self.assertEqual(self.waits, [2, 4, 5, 5])
        self.assertEqual(attempts, [0, 2, 6, 11, 16])

    def test_raises_last_error_without_an_extra_wait(self):
        last = TemporaryError("still busy")
        send = Mock(side_effect=[TemporaryError(), TemporaryError(), last])
        with self.assertRaises(TemporaryError) as caught:
            upload(send, sleep=self.waits.append)
        self.assertIs(caught.exception, last)
        self.assertEqual(self.waits, [1, 2])

    def test_one_attempt_never_retries(self):
        send = Mock(side_effect=TemporaryError())
        with self.assertRaises(TemporaryError):
            upload(send, sleep=self.waits.append, max_attempts=1)
        send.assert_called_once_with()
        self.assertEqual(self.waits, [])

    def test_stops_on_permanent_error(self):
        send = Mock(side_effect=[TemporaryError(), RejectedUpload(), "unused"])
        with self.assertRaises(RejectedUpload):
            upload(send, sleep=self.waits.append)
        self.assertEqual(send.call_count, 2)
        self.assertEqual(self.waits, [1])

    def test_cap_applies_to_first_wait_even_when_zero(self):
        send = Mock(side_effect=[TemporaryError(), "done"])
        self.assertEqual(upload(send, sleep=self.waits.append, max_delay=0), "done")
        self.assertEqual(self.waits, [0])
