from django.contrib.auth import views as auth_views
from django.urls import path

from . import api, dashboard

urlpatterns = [
    path("api/sessions/start", api.StartSessionView.as_view(), name="session-start"),
    path("api/sessions/<int:session_id>/flags", api.FlagView.as_view(), name="session-flag"),
    path("api/sessions/<int:session_id>/end", api.EndSessionView.as_view(), name="session-end"),
    path(
        "controller/login/",
        auth_views.LoginView.as_view(template_name="proctoring/login.html"),
        name="controller-login",
    ),
    path("controller/logout/", auth_views.LogoutView.as_view(), name="controller-logout"),
    path("controller/", dashboard.session_list, name="controller-list"),
    path("controller/sessions/<int:session_id>/", dashboard.session_detail, name="controller-detail"),
    path("controller/flags/<int:flag_id>/snapshot", dashboard.flag_snapshot, name="controller-snapshot"),
    path("controller/summary.json", dashboard.summary, name="controller-summary"),
    path("demo/", dashboard.demo, name="demo"),
]
