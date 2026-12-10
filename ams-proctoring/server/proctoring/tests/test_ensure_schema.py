from io import StringIO
from unittest import mock

from django.core.management import call_command
from django.test import TestCase


class EnsureSchemaTests(TestCase):
    def test_ensure_schema_noop_on_sqlite(self):
        out = StringIO()
        with mock.patch.dict("os.environ", {"PROCTOR_DB_SCHEMA": "proctoring"}):
            call_command("ensure_schema", stdout=out)
        self.assertIn("skipped", out.getvalue())

    def test_ensure_schema_noop_without_env(self):
        out = StringIO()
        with mock.patch.dict("os.environ", {}, clear=False):
            import os

            os.environ.pop("PROCTOR_DB_SCHEMA", None)
            call_command("ensure_schema", stdout=out)
        self.assertIn("skipped", out.getvalue())

    def test_schema_name_must_be_simple(self):
        from django.core.management import CommandError

        with mock.patch.dict("os.environ", {"PROCTOR_DB_SCHEMA": "bad;name"}):
            with self.assertRaises(CommandError):
                call_command("ensure_schema", stdout=StringIO())
