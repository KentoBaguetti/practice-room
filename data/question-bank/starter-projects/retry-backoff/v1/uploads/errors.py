class TemporaryError(Exception):
    """The service may accept the same upload later."""


class RejectedUpload(Exception):
    """The request must change before it can succeed."""
