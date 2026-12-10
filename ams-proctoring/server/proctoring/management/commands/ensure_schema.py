import os
import re

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError


class Command(BaseCommand):
    help = (
        "Create the Postgres schema named in PROCTOR_DB_SCHEMA so the proctoring tables "
        "live apart from AMS tables in a shared database. Does nothing on SQLite."
    )

    def handle(self, *args, **options):
        schema = os.environ.get("PROCTOR_DB_SCHEMA", "").strip()
        db = settings.DATABASES["default"]
        if schema and not re.fullmatch(r"[a-z_][a-z0-9_]{0,62}", schema):
            raise CommandError("PROCTOR_DB_SCHEMA may only use lowercase letters, digits and underscores.")
        if not schema or "postgresql" not in db["ENGINE"]:
            self.stdout.write("ensure_schema skipped (no PROCTOR_DB_SCHEMA or not Postgres).")
            return

        # Connect without the search_path option: the schema may not exist yet.
        import psycopg2

        conn = psycopg2.connect(
            dbname=db["NAME"],
            user=db["USER"],
            password=db["PASSWORD"],
            host=db["HOST"],
            port=db["PORT"] or 5432,
            sslmode=db.get("OPTIONS", {}).get("sslmode", "prefer"),
        )
        try:
            conn.autocommit = True
            with conn.cursor() as cur:
                cur.execute(f'CREATE SCHEMA IF NOT EXISTS "{schema}"')
        finally:
            conn.close()
        self.stdout.write(f"Schema '{schema}' is ready.")
