def handle_job(job, delivery):
    """Handle a delivery from an at-least-once queue."""
    delivery.send(job["job_id"], job["recipient"], job["message"])
