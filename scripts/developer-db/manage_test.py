"""Real PostgreSQL permission regressions in a disposable loopback-only cluster."""
import contextlib
import importlib.util
import io
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("developer_db", Path(__file__).with_name("manage.py"))
db = importlib.util.module_from_spec(spec)
spec.loader.exec_module(db)


class DeveloperDatabaseTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.scratch = Path(tempfile.mkdtemp(prefix="ooro-developer-db-test-"))
        db.STATE = cls.scratch / "private"
        db.CONTAINER = f"ooro-developer-permission-test-{os.getpid()}"
        db.NETWORK = db.CONTAINER + "-network"
        db.VOLUME = db.CONTAINER + "-data"
        db.PORT = 15433
        cls.addClassCleanup(cls.cleanup)
        with contextlib.redirect_stdout(io.StringIO()):
            db.provision()

    @classmethod
    def cleanup(cls):
        for command in (["docker", "rm", "-f", db.CONTAINER],
                        ["docker", "volume", "rm", db.VOLUME],
                        ["docker", "network", "rm", db.NETWORK]):
            subprocess.run(command, capture_output=True, check=False)
        shutil.rmtree(cls.scratch)

    def verify_quietly(self):
        with contextlib.redirect_stdout(io.StringIO()):
            db.verify()

    def test_actual_account_policy(self):
        self.verify_quietly()

    def test_public_table_privilege_is_detected(self):
        db.admin('GRANT SELECT ON "User" TO PUBLIC')
        try:
            with self.assertRaisesRegex(RuntimeError, "Unexpected effective SELECT privilege on User"):
                self.verify_quietly()
        finally:
            db.admin('REVOKE SELECT ON "User" FROM PUBLIC')

    def test_column_privilege_is_detected(self):
        db.admin('GRANT SELECT ("passwordHash") ON "User" TO ooro_dev')
        try:
            with self.assertRaisesRegex(RuntimeError, "Unexpected column privilege on User"):
                self.verify_quietly()
        finally:
            db.admin('REVOKE SELECT ("passwordHash") ON "User" FROM ooro_dev')

    def test_role_membership_is_detected_even_with_noinherit(self):
        db.admin('CREATE ROLE permission_group; GRANT permission_group TO ooro_dev')
        try:
            with self.assertRaisesRegex(RuntimeError, "memberships"):
                self.verify_quietly()
        finally:
            db.admin('REVOKE permission_group FROM ooro_dev; DROP ROLE permission_group')

    def test_public_function_execute_is_detected(self):
        db.admin("CREATE FUNCTION public.permission_leak() RETURNS int LANGUAGE sql AS 'SELECT 1'; "
                 "GRANT EXECUTE ON FUNCTION public.permission_leak() TO PUBLIC")
        try:
            with self.assertRaisesRegex(RuntimeError, "application functions"):
                self.verify_quietly()
        finally:
            db.admin('DROP FUNCTION public.permission_leak()')

    def test_syntax_error_cannot_be_reported_as_permission_denial(self):
        with self.assertRaisesRegex(RuntimeError, "FAIL:"):
            db.denied('SELECT this is invalid SQL', 'must fail for the right reason')

    def test_private_environment_file_can_be_sourced_without_losing_query_parameters(self):
        result = subprocess.run(['bash', '-c',
            'set -a; . "$1"; python3 -c \'import os; from urllib.parse import urlsplit; '
            'u=urlsplit(os.environ["DATABASE_URL"]); '
            'assert u.username == "ooro_dev" and u.query == "schema=public&sslmode=disable"\'',
            'private-environment-test', str(db.STATE / 'developer.env')], capture_output=True)
        self.assertEqual(result.returncode, 0, 'private environment file must export the complete URL')

    def test_z_rotation_and_revocation(self):
        with contextlib.redirect_stdout(io.StringIO()):
            db.rotate()
            db.revoke()
        self.assertFalse((db.STATE / 'developer.env').exists())
        self.assertEqual(db.admin("SELECT rolcanlogin FROM pg_roles WHERE rolname='ooro_dev'"), 'f')


if __name__ == '__main__':
    unittest.main()
