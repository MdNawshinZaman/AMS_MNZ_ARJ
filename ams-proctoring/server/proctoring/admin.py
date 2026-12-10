from django.contrib import admin

from .models import Flag, ProctorSession


class FlagInline(admin.TabularInline):
    model = Flag
    extra = 0
    fields = ("occurred_at", "code", "counted", "detail")
    readonly_fields = fields
    can_delete = False


@admin.register(ProctorSession)
class ProctorSessionAdmin(admin.ModelAdmin):
    list_display = ("full_name", "username", "exam_id", "status", "flag_count", "reported_at", "started_at")
    list_filter = ("status", "exam_id")
    search_fields = ("full_name", "username")
    exclude = ("token",)
    inlines = [FlagInline]


@admin.register(Flag)
class FlagAdmin(admin.ModelAdmin):
    list_display = ("session", "code", "counted", "occurred_at")
    list_filter = ("code", "counted")
    exclude = ("snapshot",)
