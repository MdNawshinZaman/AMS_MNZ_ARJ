"""REST API used by the watcher script running in the exam page."""
import hmac
import json
from datetime import timedelta

from django.conf import settings
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework import status
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from . import services
from .models import ProctorSession

JPEG_MAGIC = b"\xff\xd8"
PNG_MAGIC = b"\x89PNG"


def _error(message: str, code: int) -> Response:
    return Response({"detail": message}, status=code)


def _session_body(session: ProctorSession) -> dict:
    return {
        "session_id": session.pk,
        "token": session.token,
        "flag_count": session.flag_count,
        "status": session.status,
        "reported": session.is_reported,
        "report_after": services.REPORT_AFTER_FLAGS,
    }


def _authorized_session(request, session_id: int) -> ProctorSession | Response:
    session = get_object_or_404(ProctorSession, pk=session_id)
    supplied = request.headers.get("X-Proctor-Token", "")
    if not hmac.compare_digest(supplied.encode(), session.token.encode()):
        return _error("Invalid proctoring token.", status.HTTP_403_FORBIDDEN)
    return session


class StartSessionView(APIView):
    parser_classes = [JSONParser, FormParser]

    def post(self, request):
        try:
            student_id = int(request.data.get("student_id"))
            exam_id = int(request.data.get("exam_id"))
        except (TypeError, ValueError):
            return _error("student_id and exam_id are required numbers.", status.HTTP_400_BAD_REQUEST)
        try:
            session, created = services.start_or_resume(
                student_id=student_id,
                exam_id=exam_id,
                username=str(request.data.get("username") or ""),
                full_name=str(request.data.get("full_name") or ""),
                user_agent=request.headers.get("User-Agent", ""),
            )
        except services.SessionFinished as exc:
            return _error(str(exc), status.HTTP_409_CONFLICT)
        return Response(_session_body(session), status=201 if created else 200)


class FlagView(APIView):
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def post(self, request, session_id: int):
        session = _authorized_session(request, session_id)
        if isinstance(session, Response):
            return session

        code = str(request.data.get("code") or "")
        if code not in services.ALL_CODES:
            return _error(f"Unknown flag code: {code or '(empty)'}.", status.HTTP_400_BAD_REQUEST)

        raw_detail = request.data.get("detail") or "{}"
        try:
            detail = json.loads(raw_detail) if isinstance(raw_detail, str) else dict(raw_detail)
            if not isinstance(detail, dict):
                raise ValueError
        except (ValueError, TypeError):
            return _error("detail must be a JSON object.", status.HTTP_400_BAD_REQUEST)

        snapshot_bytes = None
        upload = request.FILES.get("snapshot")
        if upload is not None:
            if upload.size > settings.PROCTOR_MAX_SNAPSHOT_BYTES:
                return _error("Snapshot is larger than 1 MB.", status.HTTP_400_BAD_REQUEST)
            snapshot_bytes = upload.read()
            if not (snapshot_bytes.startswith(JPEG_MAGIC) or snapshot_bytes.startswith(PNG_MAGIC)):
                return _error("Snapshot must be a JPEG or PNG image.", status.HTTP_400_BAD_REQUEST)

        occurred_at = None
        raw_age = request.data.get("age_ms")
        raw_time = request.data.get("occurred_at")
        if raw_age not in (None, ""):
            # Preferred: how long ago it happened, so the server's clock sets the time
            # even when the exam PC's clock is wrong.
            try:
                age_ms = int(str(raw_age))
            except ValueError:
                age_ms = -1
            if age_ms < 0:
                return _error("age_ms must be a whole number of milliseconds, 0 or more.", status.HTTP_400_BAD_REQUEST)
            occurred_at = timezone.now() - timedelta(milliseconds=age_ms)
        elif raw_time:
            occurred_at = parse_datetime(str(raw_time))
            if occurred_at is None:
                return _error("occurred_at must be an ISO date-time.", status.HTTP_400_BAD_REQUEST)

        try:
            flag = services.record_flag(session, code, detail, snapshot_bytes, occurred_at)
        except services.SessionFinished as exc:
            return _error(str(exc), status.HTTP_409_CONFLICT)

        return Response(
            {"flag_count": session.flag_count, "reported": session.is_reported, "counted": flag.counted},
            status=status.HTTP_201_CREATED,
        )


class EndSessionView(APIView):
    parser_classes = [JSONParser, FormParser]

    def post(self, request, session_id: int):
        session = _authorized_session(request, session_id)
        if isinstance(session, Response):
            return session
        session = services.end_session(session)
        return Response({"status": session.status})
