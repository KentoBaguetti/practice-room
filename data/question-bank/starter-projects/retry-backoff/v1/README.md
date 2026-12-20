# Add Retry Backoff

Edit `uploads/client.py` so a temporary service failure can recover. Keep the
existing signature. The first call counts toward `max_attempts` (at least one).

- Return the first successful result unchanged, including a falsy result.
- Retry only `TemporaryError` from `send()`. Propagate other errors immediately.
- Before each retry, call the supplied `sleep(seconds)` once. Start at
  `base_delay`, double for each later retry, and cap every wait at `max_delay`.
  Both delays are nonnegative integers. Even a zero delay gets a call.
- After the last attempt, propagate its error without another wait.

With five attempts, a base of 2 and a cap of 5, four failures followed by success
should record waits of `[2, 4, 5, 5]`. Run
`python3 -m unittest discover -s tests -v`. Tests pass a fake clock and a
scripted sender. No real sleeps or network calls are needed.
