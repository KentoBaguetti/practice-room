import unittest
from unittest.mock import Mock

from uploads.client import upload
from uploads.errors import RejectedUpload, TemporaryError


class AuthorChecks(unittest.TestCase):
    def test_contract(self):
        waits = []
        send = Mock(side_effect=[TemporaryError()] * 4 + [False])
        self.assertIs(upload(send, sleep=waits.append, max_attempts=5, base_delay=3, max_delay=10), False)
        self.assertEqual(waits, [3, 6, 10, 10])
        self.assertEqual(send.call_count, 5)

        receipt = "upload-73"
        send = Mock(side_effect=[TemporaryError(), receipt])
        waits = []
        self.assertEqual(upload(send, sleep=waits.append), receipt)
        self.assertEqual(waits, [1])
        self.assertEqual(send.call_count, 2)

    def test_edges(self):
        for last in (RejectedUpload(), TemporaryError()):
            send = Mock(side_effect=[TemporaryError(), last])
            waits = []
            attempts = 2 if isinstance(last, TemporaryError) else 4
            with self.assertRaises(type(last)) as error:
                upload(send, sleep=waits.append, max_attempts=attempts, max_delay=0)
            self.assertIs(error.exception, last)
            self.assertEqual(waits, [0])
            self.assertEqual(send.call_count, 2)
