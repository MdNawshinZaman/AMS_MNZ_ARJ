from django.db import models
from django.db.models import Q


class ProctorSession(models.Model):
    """One applicant sitting one exam under proctoring."""

    STATUS_ACTIVE = "active"
    STATUS_FINISHED = "finished"
    STATUS_CHOICES = [(STATUS_ACTIVE, "Active"), (STATUS_FINISHED, "Finished")]

    student_id = models.IntegerField()
    exam_id = models.IntegerField()
    username = models.CharField(max_length=150, blank=True)
    full_name = models.CharField(max_length=255, blank=True)
    token = models.CharField(max_length=40, unique=True)
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default=STATUS_ACTIVE)
    flag_count = models.PositiveIntegerField(default=0)
    started_at = models.DateTimeField(auto_now_add=True)
    ended_at = models.DateTimeField(null=True, blank=True)
    reported_at = models.DateTimeField(null=True, blank=True)
    user_agent = models.CharField(max_length=500, blank=True)

    class Meta:
        ordering = ["-started_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["student_id", "exam_id"],
                condition=Q(status="active"),
                name="one_active_session_per_student_exam",
            )
        ]

    @property
    def is_reported(self) -> bool:
        return self.reported_at is not None

    def __str__(self):
        return f"{self.full_name or self.username} - exam {self.exam_id}"


class Flag(models.Model):
    """One rule violation (or a recorded offline gap) with optional evidence."""

    session = models.ForeignKey(ProctorSession, on_delete=models.CASCADE, related_name="flags")
    code = models.CharField(max_length=32)
    counted = models.BooleanField(default=True)
    detail = models.JSONField(default=dict, blank=True)
    snapshot = models.BinaryField(null=True, blank=True)
    occurred_at = models.DateTimeField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["occurred_at", "id"]

    @property
    def snapshot_type(self) -> str:
        data = bytes(self.snapshot or b"")
        return "image/png" if data.startswith(b"\x89PNG") else "image/jpeg"

    def __str__(self):
        return f"{self.code} @ {self.occurred_at:%H:%M:%S}"
