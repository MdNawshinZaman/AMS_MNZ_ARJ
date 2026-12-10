import os
from datetime import timedelta
from io import StringIO
from unittest import mock

from django.contrib.auth.models import Group, User
from django.core.management import CommandError, call_command
from django.test import TestCase, override_settings
from django.utils import timezone

from proctoring.models import Flag, ProctorSession
from proctoring.tests.test_api import TINY_JPEG

GROUP = "Exam Controller"


def make_session(student_id, reported=False, name="Applicant"):
    return ProctorSession.objects.create(
        student_id=student_id,
        exam_id=1,
        username=f"user{student_id}",
        full_name=f"{name} {student_id}",
        token=f"{student_id:040d}",
        reported_at=timezone.now() if reported else None,
        flag_count=4 if reported else 0,
    )


class DashboardTestBase(TestCase):
    def setUp(self):
        group = Group.objects.create(name=GROUP)
        self.controller = User.objects.create_user("ctrl", password="pass-1234-xyz", is_staff=True)
        self.controller.groups.add(group)
        self.outsider = User.objects.create_user("other", password="pass-1234-xyz")

    def login_controller(self):
        self.client.force_login(self.controller)


class AccessTests(DashboardTestBase):
    def test_list_requires_login(self):
        res = self.client.get("/controller/")
        self.assertEqual(res.status_code, 302)
        self.assertTrue(res["Location"].startswith("/controller/login/"))

    def test_non_controller_forbidden(self):
        self.client.force_login(self.outsider)
        self.assertEqual(self.client.get("/controller/").status_code, 403)

    def test_login_page_renders(self):
        self.assertEqual(self.client.get("/controller/login/").status_code, 200)


class ListAndDetailTests(DashboardTestBase):
    def test_list_orders_reported_first(self):
        make_session(1)
        reported = make_session(2, reported=True)
        make_session(3)
        self.login_controller()
        res = self.client.get("/controller/")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.context["sessions"][0].pk, reported.pk)
        self.assertContains(res, "Reported")

    def test_detail_shows_flags_in_time_order(self):
        session = make_session(1)
        now = timezone.now()
        late = Flag.objects.create(session=session, code="PHONE", occurred_at=now)
        early = Flag.objects.create(session=session, code="LOOK_AWAY", occurred_at=now - timedelta(minutes=5))
        self.login_controller()
        res = self.client.get(f"/controller/sessions/{session.pk}/")
        self.assertEqual(res.status_code, 200)
        self.assertEqual([f.pk for f in res.context["flags"]], [early.pk, late.pk])

    def test_snapshot_served(self):
        session = make_session(1)
        flag = Flag.objects.create(session=session, code="PHONE", occurred_at=timezone.now(), snapshot=TINY_JPEG)
        url = f"/controller/flags/{flag.pk}/snapshot"
        self.assertEqual(self.client.get(url).status_code, 302)
        self.login_controller()
        res = self.client.get(url)
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res["Content-Type"], "image/jpeg")
        self.assertEqual(res.content, TINY_JPEG)

    def test_summary_json(self):
        make_session(1)
        reported = make_session(2, reported=True)
        self.login_controller()
        body = self.client.get("/controller/summary.json").json()
        self.assertEqual(body["reported_ids"], [reported.pk])
        self.assertEqual(body["active_count"], 2)
        self.assertEqual(body["reported"][0]["full_name"], reported.full_name)


class CreateControllerTests(TestCase):
    def test_create_controller_needs_password_env(self):
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("PROCTOR_CONTROLLER_PASSWORD", None)
            with self.assertRaises(CommandError):
                call_command("create_controller", "boss", stdout=StringIO())
        with mock.patch.dict(os.environ, {"PROCTOR_CONTROLLER_PASSWORD": "a-long-pass-987"}):
            call_command("create_controller", "boss", stdout=StringIO())
            call_command("create_controller", "boss", stdout=StringIO())  # update, no error
        user = User.objects.get(username="boss")
        self.assertTrue(user.is_staff)
        self.assertTrue(user.groups.filter(name=GROUP).exists())
        self.assertTrue(user.check_password("a-long-pass-987"))


class DemoPageTests(TestCase):
    @override_settings(DEBUG=False)
    def test_demo_page_hidden_when_not_debug(self):
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("PROCTOR_DEMO_PAGE", None)
            self.assertEqual(self.client.get("/demo/").status_code, 404)

    @override_settings(DEBUG=False)
    def test_demo_page_enabled_by_env(self):
        with mock.patch.dict(os.environ, {"PROCTOR_DEMO_PAGE": "1"}):
            res = self.client.get("/demo/")
        self.assertEqual(res.status_code, 200)
        self.assertContains(res, "watcher.js")

    @mock.patch.dict(os.environ, {"PROCTOR_DEMO_PAGE": "1"})
    def test_demo_uses_a_fresh_exam_each_load(self):
        # A finished demo session must not block the next demo run.
        first = self.client.get("/demo/").context["exam_id"]
        self.assertGreater(first, 1_000_000)
        self.assertEqual(self.client.get("/demo/?exam=42").context["exam_id"], 42)
        self.assertContains(self.client.get("/demo/?exam=42"), "examId: 42")
