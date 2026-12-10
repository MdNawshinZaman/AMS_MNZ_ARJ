"""Exam controller dashboard (server-rendered pages) and the demo page."""
import os
import time
from functools import wraps

from django.conf import settings
from django.contrib.auth.views import redirect_to_login
from django.db.models import Case, IntegerField, Value, When
from django.http import Http404, HttpResponse, HttpResponseForbidden, JsonResponse
from django.shortcuts import get_object_or_404, render

from .models import Flag, ProctorSession

CONTROLLER_GROUP = "Exam Controller"

RULE_LABELS = {
    "LOOK_AWAY": "Looked away from the screen",
    "MULTIPLE_PEOPLE": "More than one person",
    "PHONE": "Mobile phone",
    "OTHER_DEVICE": "Other device",
    "BOOK": "Book",
    "TAB_SWITCH": "Left the exam window",
    "FULLSCREEN_EXIT": "Left full screen",
    "CAMERA_OFF": "Camera off or covered",
    "LEFT_EXAM": "Left the exam page",
    "PROCTORING_OFFLINE": "Proctoring offline (not counted)",
}


def is_controller(user) -> bool:
    return user.is_active and (
        user.is_superuser or (user.is_staff and user.groups.filter(name=CONTROLLER_GROUP).exists())
    )


def controller_required(view):
    @wraps(view)
    def wrapper(request, *args, **kwargs):
        if not request.user.is_authenticated:
            return redirect_to_login(request.get_full_path(), settings.LOGIN_URL)
        if not is_controller(request.user):
            return HttpResponseForbidden("This page is for the exam controller only.")
        return view(request, *args, **kwargs)

    return wrapper


def _sessions_reported_first():
    return ProctorSession.objects.annotate(
        reported_rank=Case(When(reported_at__isnull=False, then=Value(0)), default=Value(1), output_field=IntegerField())
    ).order_by("reported_rank", "-reported_at", "-started_at")


@controller_required
def session_list(request):
    sessions = list(_sessions_reported_first()[:500])
    template = "proctoring/_session_rows.html" if request.GET.get("rows") == "1" else "proctoring/session_list.html"
    return render(request, template, {"sessions": sessions})


@controller_required
def session_detail(request, session_id: int):
    session = get_object_or_404(ProctorSession, pk=session_id)
    flags = list(session.flags.defer("snapshot").order_by("occurred_at", "id"))
    for flag in flags:
        flag.label = RULE_LABELS.get(flag.code, flag.code)
    has_snapshot = set(
        session.flags.filter(snapshot__isnull=False).values_list("pk", flat=True)
    )
    return render(
        request,
        "proctoring/session_detail.html",
        {"session": session, "flags": flags, "has_snapshot": has_snapshot},
    )


@controller_required
def flag_snapshot(request, flag_id: int):
    flag = get_object_or_404(Flag, pk=flag_id)
    if not flag.snapshot:
        raise Http404("No snapshot for this flag.")
    response = HttpResponse(bytes(flag.snapshot), content_type=flag.snapshot_type)
    response["Cache-Control"] = "private, max-age=3600"
    return response


@controller_required
def summary(request):
    reported = list(
        ProctorSession.objects.filter(reported_at__isnull=False)
        .order_by("reported_at")
        .values("id", "full_name", "username", "exam_id")
    )
    return JsonResponse(
        {
            "reported_ids": [row["id"] for row in reported],
            "reported": reported,
            "active_count": ProctorSession.objects.filter(status=ProctorSession.STATUS_ACTIVE).count(),
        }
    )


def demo(request):
    if not (settings.DEBUG or os.environ.get("PROCTOR_DEMO_PAGE") == "1"):
        raise Http404()
    # Each page load is a new demo exam, so a finished demo never blocks the next run.
    try:
        exam_id = int(request.GET.get("exam", ""))
    except ValueError:
        exam_id = int(time.time())
    return render(request, "proctoring/demo.html", {"exam_id": exam_id})
