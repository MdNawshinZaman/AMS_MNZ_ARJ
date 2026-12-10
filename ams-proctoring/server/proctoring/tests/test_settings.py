import os
import subprocess
import sys
from pathlib import Path

from django.test import SimpleTestCase

SERVER_DIR = Path(__file__).resolve().parents[2]


def debug_value(extra_env: dict) -> str:
    env = {k: v for k, v in os.environ.items() if k not in {"DEBUG", "RENDER", "SECRET_KEY"}}
    env.update(extra_env)
    code = "import proctor_server.settings as s; print(s.DEBUG)"
    out = subprocess.run([sys.executable, "-c", code], cwd=SERVER_DIR, env=env, capture_output=True, text=True)
    return out.stdout.strip() or out.stderr.strip().splitlines()[-1]


class SettingsTests(SimpleTestCase):
    def test_debug_defaults_on_locally(self):
        self.assertEqual(debug_value({}), "True")

    def test_debug_defaults_off_on_render(self):
        # Render sets RENDER=true; a deploy without the blueprint must not run in DEBUG.
        self.assertEqual(debug_value({"RENDER": "true", "SECRET_KEY": "x" * 50}), "False")

    def test_render_without_secret_key_refuses_to_start(self):
        self.assertIn("SECRET_KEY must be set", debug_value({"RENDER": "true"}))
