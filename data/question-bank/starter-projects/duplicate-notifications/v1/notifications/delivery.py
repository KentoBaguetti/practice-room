class Delivery:
    """Record sends for this exercise without calling a real provider."""

    def __init__(self):
        self.sent = []

    def send(self, job_id, recipient, message):
        self.sent.append((job_id, recipient, message))
