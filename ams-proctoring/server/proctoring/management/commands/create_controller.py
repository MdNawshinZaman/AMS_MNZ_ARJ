import os

from django.contrib.auth.models import Group, User
from django.core.management.base import BaseCommand, CommandError

from proctoring.dashboard import CONTROLLER_GROUP


class Command(BaseCommand):
    help = "Create or update an exam controller account. Password comes from PROCTOR_CONTROLLER_PASSWORD."

    def add_arguments(self, parser):
        parser.add_argument("username")

    def handle(self, *args, username, **options):
        password = os.environ.get("PROCTOR_CONTROLLER_PASSWORD", "")
        if not password:
            raise CommandError("Set PROCTOR_CONTROLLER_PASSWORD before running this command.")
        group, _ = Group.objects.get_or_create(name=CONTROLLER_GROUP)
        user, created = User.objects.get_or_create(username=username)
        user.is_staff = True
        user.is_active = True
        user.set_password(password)
        user.save()
        user.groups.add(group)
        self.stdout.write(f"{'Created' if created else 'Updated'} exam controller '{username}'.")
