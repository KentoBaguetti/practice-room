from uploads.errors import TemporaryError


def upload(send, *, sleep, max_attempts=3, base_delay=1, max_delay=8):
    return send()
