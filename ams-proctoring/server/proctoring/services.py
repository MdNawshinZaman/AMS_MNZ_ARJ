"""Business rules for proctoring sessions: start/resume, flag counting, reporting."""
import secrets
from datetime import datetime

from django.db import transaction
from django.utils import timezone

from .models import Flag, ProctorSession

COUNTED_CODES = frozenset(
    {
        "LOOK_AWAY",
        "MULTIPLE_PEOPLE",
        "PHONE",
        "OTHER_DEVICE",
        "BOOK",
        "TAB_SWITCH",
        "FULLSCREEN_EXIT",
        "CAMERA_OFF",
        "LEFT_EXAM",
    }
)
ALL_CODES = COUNTED_CODES | {"PROCTORING_OFFLINE"}

# A session is reported once its counted flags go above this number.
REPORT_AFTER_FLAGS = 3


class SessionFinished(Exception):
    """The session (or the exam) is already finished."""


def start_or_resume(
    student_id: int, exam_id: int, username: str, full_name: str, user_agent: str
) -> tuple[ProctorSession, bool]:
    """Return the active session for this student+exam, creating one if needed.

    Raises SessionFinished when the only sessions for this pair are finished.
    """
    with transaction.atomic():
        active = (
            ProctorSession.objects.select_for_update()
            .filter(student_id=student_id, exam_id=exam_id, status=ProctorSession.STATUS_ACTIVE)
            .first()
        )
        if active:
            return active, False
        if ProctorSession.objects.filter(student_id=student_id, exam_id=exam_id).exists():
            raise SessionFinished("This exam is already finished.")
        session = ProctorSession.objects.create(
            student_id=student_id,
            exam_id=exam_id,
            username=username[:150],
            full_name=full_name[:255],
            user_agent=user_agent[:500],
            token=secrets.token_hex(20),
        )
        return session, True


def _clamp(occurred_at: datetime | None, session: ProctorSession) -> datetime:
    now = timezone.now()
    if occurred_at is None:
        return now
    return min(max(occurred_at, session.started_at), now)


def record_flag(
    session: ProctorSession,
    code: str,
    detail: dict,
    snapshot_bytes: bytes | None,
    occurred_at: datetime | None,
) -> Flag:
    """Store a flag, update the count, and mark the session reported when needed."""
    with transaction.atomic():
        locked = ProctorSession.objects.select_for_update().get(pk=session.pk)
        if locked.status == ProctorSession.STATUS_FINISHED:
            raise SessionFinished("This exam is already finished.")
        counted = code in COUNTED_CODES
        flag = Flag.objects.create(
            session=locked,
            code=code,
            counted=counted,
            detail=detail,
            snapshot=snapshot_bytes,
            occurred_at=_clamp(occurred_at, locked),
        )
        if counted:
            locked.flag_count += 1
            if locked.flag_count > REPORT_AFTER_FLAGS and locked.reported_at is None:
                locked.reported_at = timezone.now()
            locked.save(update_fields=["flag_count", "reported_at"])
        session.flag_count = locked.flag_count
        session.reported_at = locked.reported_at
        return flag


def end_session(session: ProctorSession) -> ProctorSession:
    """Finish the session. Calling it again changes nothing."""
    with transaction.atomic():
        locked = ProctorSession.objects.select_for_update().get(pk=session.pk)
        if locked.status != ProctorSession.STATUS_FINISHED:
            locked.status = ProctorSession.STATUS_FINISHED
            locked.ended_at = timezone.now()
            locked.save(update_fields=["status", "ended_at"])
        return locked
