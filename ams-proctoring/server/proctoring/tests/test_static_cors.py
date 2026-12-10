from django.core.management import get_commands
from django.test import SimpleTestCase, override_settings

PORTAL = "http://localhost:3000"
MODEL = "/static/proctoring/mediapipe/face_landmarker.task"


# The exam portal is another site; the browser only lets it read the
# watcher's model files if they carry the CORS header (WhiteNoise adds it).
@override_settings(WHITENOISE_USE_FINDERS=True, WHITENOISE_AUTOREFRESH=True)
class StaticCorsTests(SimpleTestCase):
    def test_model_files_can_be_read_by_the_exam_portal(self):
        res = self.client.get(MODEL, HTTP_ORIGIN=PORTAL)
        self.assertEqual(res.status_code, 200)
        self.assertIn(res.headers.get("Access-Control-Allow-Origin"), ("*", PORTAL))

    def test_local_runserver_serves_static_through_whitenoise(self):
        # Django's own runserver static handler skips middleware, so no CORS header locally.
        self.assertEqual(get_commands()["runserver"], "whitenoise.runserver_nostatic")
