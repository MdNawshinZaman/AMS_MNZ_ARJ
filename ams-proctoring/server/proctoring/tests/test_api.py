import base64
from datetime import timedelta

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from proctoring.models import Flag, ProctorSession

# Smallest valid JPEG (1x1 px).
TINY_JPEG = base64.b64decode(
    "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////"
    "////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBAB"
    "AAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA="
)

START = {"student_id": 7, "exam_id": 3, "username": "applicant-a", "full_name": "Applicant A"}


class ApiTestBase(TestCase):
    def setUp(self):
        self.client = APIClient()

    def start(self, **overrides):
        return self.client.post("/api/sessions/start", {**START, **overrides}, format="json")

    def flag(self, session_id, token, code="LOOK_AWAY", **extra):
        data = {"code": code, **extra}
        return self.client.post(
            f"/api/sessions/{session_id}/flags",
            data,
            format="multipart",
            HTTP_X_PROCTOR_TOKEN=token,
        )

    def end(self, session_id, token):
        return self.client.post(f"/api/sessions/{session_id}/end", HTTP_X_PROCTOR_TOKEN=token)

    def started(self):
        body = self.start().json()
        return body["session_id"], body["token"]


class StartTests(ApiTestBase):
    def test_start_creates_session(self):
        res = self.start()
        self.assertEqual(res.status_code, 201)
        body = res.json()
        self.assertEqual(len(body["token"]), 40)
        self.assertEqual(body["flag_count"], 0)
        self.assertFalse(body["reported"])
        self.assertEqual(body["report_after"], 3)
        self.assertEqual(body["status"], "active")
        session = ProctorSession.objects.get(pk=body["session_id"])
        self.assertEqual(session.full_name, "Applicant A")

    def test_start_resumes_active_session(self):
        first = self.start().json()
        res = self.start()
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["session_id"], first["session_id"])
        self.assertEqual(res.json()["token"], first["token"])
        self.assertEqual(ProctorSession.objects.count(), 1)

    def test_start_after_finished_conflicts(self):
        sid, token = self.started()
        self.end(sid, token)
        res = self.start()
        self.assertEqual(res.status_code, 409)

    def test_start_requires_ids(self):
        res = self.client.post("/api/sessions/start", {"username": "x"}, format="json")
        self.assertEqual(res.status_code, 400)


class FlagTests(ApiTestBase):
    def test_flag_requires_token(self):
        sid, _ = self.started()
        res = self.flag(sid, "0" * 40)
        self.assertEqual(res.status_code, 403)
        self.assertEqual(Flag.objects.count(), 0)

    def test_unknown_code_rejected(self):
        sid, token = self.started()
        res = self.flag(sid, token, code="FOO")
        self.assertEqual(res.status_code, 400)

    def test_flag_counts_and_reports_on_fourth(self):
        sid, token = self.started()
        for expected in (1, 2, 3):
            body = self.flag(sid, token).json()
            self.assertEqual(body["flag_count"], expected)
            self.assertFalse(body["reported"])
        res = self.flag(sid, token)
        self.assertEqual(res.status_code, 201)
        body = res.json()
        self.assertEqual(body["flag_count"], 4)
        self.assertTrue(body["reported"])
        self.assertIsNotNone(ProctorSession.objects.get(pk=sid).reported_at)

    def test_offline_entry_not_counted(self):
        sid, token = self.started()
        body = self.flag(sid, token, code="PROCTORING_OFFLINE").json()
        self.assertFalse(body["counted"])
        self.assertEqual(body["flag_count"], 0)
        self.assertEqual(Flag.objects.get().code, "PROCTORING_OFFLINE")

    def test_detail_json_stored(self):
        sid, token = self.started()
        self.flag(sid, token, detail='{"seconds": 5.2, "yawDeg": 41}')
        self.assertEqual(Flag.objects.get().detail, {"seconds": 5.2, "yawDeg": 41})

    def test_snapshot_stored(self):
        sid, token = self.started()
        snap = SimpleUploadedFile("s.jpg", TINY_JPEG, content_type="image/jpeg")
        res = self.flag(sid, token, snapshot=snap)
        self.assertEqual(res.status_code, 201)
        self.assertTrue(bytes(Flag.objects.get().snapshot).startswith(b"\xff\xd8"))

    def test_snapshot_too_large_rejected(self):
        sid, token = self.started()
        big = SimpleUploadedFile("s.jpg", b"\xff\xd8" + b"0" * 1_048_575, content_type="image/jpeg")
        self.assertEqual(self.flag(sid, token, snapshot=big).status_code, 400)
        fake = SimpleUploadedFile("s.jpg", b"not an image", content_type="image/jpeg")
        self.assertEqual(self.flag(sid, token, snapshot=fake).status_code, 400)
        self.assertEqual(Flag.objects.count(), 0)

    def test_occurred_at_clamped(self):
        sid, token = self.started()
        session = ProctorSession.objects.get(pk=sid)
        self.flag(sid, token, occurred_at="2000-01-01T00:00:00Z")
        self.flag(sid, token, occurred_at="2100-01-01T00:00:00Z")
        past, future = Flag.objects.order_by("id")
        self.assertEqual(past.occurred_at, session.started_at)
        self.assertLessEqual(future.occurred_at, timezone.now())
        self.assertGreaterEqual(future.occurred_at, session.started_at)

    def test_occurred_at_kept_when_valid(self):
        sid, token = self.started()
        when = timezone.now()
        self.flag(sid, token, occurred_at=when.isoformat())
        self.assertEqual(Flag.objects.get().occurred_at.replace(microsecond=0), when.replace(microsecond=0))

    def test_age_ms_uses_server_clock(self):
        sid, token = self.started()
        ProctorSession.objects.filter(pk=sid).update(started_at=timezone.now() - timedelta(minutes=1))
        # The PC clock is wrong (year 2000), but the event happened 2 s ago by its own count.
        self.flag(sid, token, occurred_at="2000-01-01T00:00:00Z", age_ms="2000")
        stored = Flag.objects.get().occurred_at
        expected = timezone.now() - timedelta(seconds=2)
        self.assertLess(abs((stored - expected).total_seconds()), 1.5)

    def test_bad_age_ms_rejected(self):
        sid, token = self.started()
        self.assertEqual(self.flag(sid, token, age_ms="soon").status_code, 400)
        self.assertEqual(self.flag(sid, token, age_ms="-5").status_code, 400)

    def test_flag_after_end_conflicts(self):
        sid, token = self.started()
        self.end(sid, token)
        self.assertEqual(self.flag(sid, token).status_code, 409)

    def test_flag_unknown_session_404(self):
        self.assertEqual(self.flag(99999, "0" * 40).status_code, 404)


class EndTests(ApiTestBase):
    def test_end_is_idempotent(self):
        sid, token = self.started()
        first = self.end(sid, token)
        self.assertEqual(first.status_code, 200)
        self.assertEqual(first.json()["status"], "finished")
        ended_at = ProctorSession.objects.get(pk=sid).ended_at
        second = self.end(sid, token)
        self.assertEqual(second.status_code, 200)
        self.assertEqual(ProctorSession.objects.get(pk=sid).ended_at, ended_at)

    def test_end_requires_token(self):
        sid, _ = self.started()
        self.assertEqual(self.end(sid, "0" * 40).status_code, 403)


class CorsTests(ApiTestBase):
    def test_cors_allows_portal_origin(self):
        res = self.client.options(
            "/api/sessions/start",
            HTTP_ORIGIN="http://localhost:3000",
            HTTP_ACCESS_CONTROL_REQUEST_METHOD="POST",
            HTTP_ACCESS_CONTROL_REQUEST_HEADERS="x-proctor-token",
        )
        self.assertEqual(res["Access-Control-Allow-Origin"], "http://localhost:3000")
        self.assertIn("x-proctor-token", res["Access-Control-Allow-Headers"])
