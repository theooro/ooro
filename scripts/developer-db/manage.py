#!/usr/bin/env python3
"""Manage a dedicated, loopback-only synthetic PostgreSQL cluster. No remote URLs accepted."""
import argparse
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import re
import secrets
import stat
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
CONTAINER = "ooro-developer-db"
DATABASE = "ooro_developer"
ROLE = "ooro_dev"
OWNER = "ooro_dev_owner"
PORT = 15432
NETWORK = "ooro-developer-private"
VOLUME = "ooro-developer-data"
LABEL = "com.ooro.developer-db=developer-synthetic-v1"
STATE = Path.home() / ".local/share/ooro/developer-db/developer"
ALLOWED = {"LayoutTemplate", "LayoutRevision", "NewsAnnouncement"}


class CommandError(RuntimeError):
    def __init__(self, command, result):
        super().__init__(f"{Path(command).name} failed (exit {result.returncode}); output suppressed")
        self.sqlstates = set(re.findall(r"(?:ERROR|FATAL):\s+([0-9A-Z]{5})\b", result.stderr))
        # libpq startup errors arrive before psql can set its verbosity.
        if "FATAL:" in result.stderr:
            if "pg_hba.conf rejects connection" in result.stderr or "is not permitted to log in" in result.stderr:
                self.sqlstates.add("28000")
            if "password authentication failed for user" in result.stderr:
                self.sqlstates.add("28P01")
            if "permission denied for database" in result.stderr:
                self.sqlstates.add("42501")


def run(args, *, data=None, env=None):
    result = subprocess.run(args, input=data, text=True, capture_output=True,
                            env=env, cwd=ROOT, timeout=180)
    if result.returncode:
        # Child output may contain connection URLs, SQL or secrets. Never echo it.
        raise CommandError(args[0], result)
    return result.stdout.strip()


def private_file(path, content):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w") as handle:
        handle.write(content)


def metadata():
    info = json.loads(run(["docker", "inspect", CONTAINER]))[0]
    if info["Config"].get("Labels", {}).get("com.ooro.developer-db") != "developer-synthetic-v1":
        raise RuntimeError("Refusing a container without the dedicated synthetic-cluster label")
    bindings = info["HostConfig"]["PortBindings"]
    if bindings != {"5432/tcp": [{"HostIp": "127.0.0.1", "HostPort": str(PORT)}]}:
        raise RuntimeError("Database port must be published exclusively on 127.0.0.1:15432")
    if info["HostConfig"]["NetworkMode"] == "host":
        raise RuntimeError("Host networking is forbidden")
    if info["NetworkSettings"]["Networks"].keys() != {NETWORK}:
        raise RuntimeError("Unexpected network attached to synthetic database")
    return info


def admin(sql, database=DATABASE):
    metadata()
    return run(["docker", "exec", "-i", CONTAINER, "psql", "-XAtq",
                "-v", "ON_ERROR_STOP=1", "-U", OWNER, "-d", database], data=sql)


def developer(sql, database=DATABASE, *, password_file=None):
    metadata()
    env = os.environ.copy()
    # Do not inherit another database's credentials or libpq service configuration.
    for key in list(env):
        if key.startswith("PG"):
            del env[key]
    env.update(PGPASSFILE=str(password_file or STATE / "developer.pgpass"),
               PGCONNECT_TIMEOUT="5", PGSSLMODE="disable")
    return run(["psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=sqlstate", "-h", "127.0.0.1",
                "-p", str(PORT), "-U", ROLE, "-d", database], data=sql, env=env)


def check(condition, label):
    if not condition:
        raise RuntimeError(f"FAIL: {label}")
    print(f"PASS: {label}")


def denied(sql, label, database=DATABASE):
    try:
        developer(sql, database)
    except CommandError as error:
        # A denial must be a server permission/authentication rejection, not an unavailable server.
        expected = {"42501"} if database == DATABASE else {"28000", "42501"}
        check(bool(error.sqlstates & expected) and developer("SELECT current_user") == ROLE, label)
        return
    raise RuntimeError(f"FAIL: {label}")


def credentials(password):
    # Quotes are valid for dotenv and prevent '&' being interpreted by a shell.
    return (f"DATABASE_URL='postgresql://{ROLE}:{password}@127.0.0.1:{PORT}/{DATABASE}?schema=public&sslmode=disable'\n",
            f"127.0.0.1:{PORT}:*:{ROLE}:{password}\n")


def provision():
    if STATE.exists():
        raise RuntimeError("State already exists; use verify/rotate/revoke. Do not overwrite credentials")
    existing = subprocess.run(["docker", "inspect", CONTAINER], capture_output=True)
    if existing.returncode == 0:
        raise RuntimeError("Container already exists; refusing to adopt or overwrite it")
    STATE.mkdir(parents=True, mode=0o700)
    os.chmod(STATE, 0o700)
    owner_password = secrets.token_hex(32)
    password = secrets.token_hex(32)
    private_file(STATE / "owner-password", owner_password + "\n")
    expires = (datetime.now(timezone.utc) + timedelta(days=90)).isoformat()
    hba = (f"local all {OWNER} trust\n"
           f"host {DATABASE} {ROLE} 0.0.0.0/0 scram-sha-256\n"
           f"host all {ROLE} 0.0.0.0/0 reject\n"
           f"host {DATABASE} {OWNER} 0.0.0.0/0 scram-sha-256\n"
           "host all all 0.0.0.0/0 reject\nhost all all ::0/0 reject\n")
    private_file(STATE / "pg_hba.conf", hba)
    # Nonsecret policy must be readable by PostgreSQL's container UID.
    # The enclosing operator directory remains 0700.
    os.chmod(STATE / "pg_hba.conf", 0o644)
    # No other services or production network can attach implicitly.
    run(["docker", "network", "create", "--label", LABEL, NETWORK])
    run(["docker", "volume", "create", "--label", LABEL, VOLUME])
    run(["docker", "run", "--detach", "--name", CONTAINER, "--label", LABEL,
         "--network", NETWORK, "--restart", "unless-stopped",
         "--publish", f"127.0.0.1:{PORT}:5432",
         "--mount", f"type=volume,src={VOLUME},dst=/var/lib/postgresql/data",
         "--mount", f"type=bind,src={STATE / 'owner-password'},dst=/run/secrets/owner-password,readonly",
         "--mount", f"type=bind,src={STATE / 'pg_hba.conf'},dst=/etc/ooro-pg_hba.conf,readonly",
         "--env", f"POSTGRES_USER={OWNER}", "--env", f"POSTGRES_DB={DATABASE}",
         "--env", "POSTGRES_PASSWORD_FILE=/run/secrets/owner-password",
         "postgres:16-alpine", "-c", "hba_file=/etc/ooro-pg_hba.conf",
         "-c", "password_encryption=scram-sha-256", "-c", "log_statement=none",
         "-c", "log_min_error_statement=panic"])
    for _ in range(60):
        try:
            if admin("SELECT 1") == "1":
                break
        except RuntimeError:
            time.sleep(1)
    else:
        raise RuntimeError("Dedicated PostgreSQL did not become ready")
    env = os.environ.copy()
    env["DATABASE_URL"] = f"postgresql://{OWNER}:{owner_password}@127.0.0.1:{PORT}/{DATABASE}?schema=public&sslmode=disable"
    # Only apps/api owns and runs migrations; never db push or migrate reset.
    run(["pnpm", "--filter", "@ooro/api", "exec", "prisma", "migrate", "deploy"], env=env)
    admin(f"CREATE ROLE {ROLE} LOGIN PASSWORD '{password}' VALID UNTIL '{expires}' "
          "NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 5;")
    admin((HERE / "policy.sql").read_text())
    admin((HERE / "seed.sql").read_text())
    env_text, pgpass = credentials(password)
    private_file(STATE / "developer.env", env_text)
    private_file(STATE / "developer.pgpass", pgpass)
    private_file(STATE / "access.json", json.dumps({"expires": expires,
                 "staging": "not configured", "delivery": "pending approved secure sharing"}, indent=2) + "\n")
    print("Prepared synthetic cluster; credentials retained in private operator storage, never printed.")
    verify()


def verify():
    metadata()
    check(stat.S_IMODE(STATE.stat().st_mode) == 0o700, "operator directory mode 0700")
    for name in ("owner-password", "developer.env", "developer.pgpass", "access.json"):
        check(stat.S_IMODE((STATE / name).stat().st_mode) == 0o600, f"{name} mode 0600")
    check(stat.S_IMODE((STATE / "pg_hba.conf").stat().st_mode) == 0o644, "nonsecret HBA policy readable by container")
    check(developer("SELECT current_user || ':' || current_database()") == f"{ROLE}:{DATABASE}",
          "actual developer password authenticates over loopback TCP")
    check(developer("SELECT count(*) FROM pg_roles WHERE rolname=current_user AND NOT "
                    "(rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls) "
                    "AND rolconnlimit=5 AND rolvaliduntil > now() AND rolvaliduntil <= now()+interval '91 days'") == "1",
          "role restrictions, connection limit and credential expiry")
    check(developer("SELECT count(*) FROM pg_auth_members WHERE member=(SELECT oid FROM pg_roles WHERE rolname=current_user)") == "0",
          "no inherited or SET ROLE memberships")
    check(developer("SELECT count(*) FROM pg_database WHERE datallowconn AND datname <> current_database() "
                    "AND has_database_privilege(current_user,oid,'CONNECT')") == "0",
          "effective CONNECT, including PUBLIC, denied for every other database")
    check(developer("SELECT has_database_privilege(current_user,current_database(),'CREATE') OR "
                    "has_database_privilege(current_user,current_database(),'TEMP') OR "
                    "has_schema_privilege(current_user,'public','CREATE')") == "f", "no database/schema creation or temporary objects")
    check(developer("SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace "
                    "WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND "
                    "n.nspname !~ '^pg_toast' AND c.relowner=(SELECT oid FROM pg_roles WHERE rolname=current_user)") == "0",
          "no owned application objects")
    relations = json.loads(developer("SELECT json_agg(json_build_object('name',relname,'privileges', "
        "(SELECT json_object_agg(priv,has_table_privilege(current_user,c.oid,priv)) "
        "FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) priv), "
        "'columns',has_any_column_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) "
        "FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace "
        "WHERE n.nspname='public' AND relkind IN ('r','v','m','p')"))
    for relation in relations:
        table = relation['name']
        for privilege in ("SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER"):
            allowed = table in ALLOWED and privilege in ("SELECT", "INSERT", "UPDATE", "DELETE")
            if relation['privileges'][privilege] != allowed:
                raise RuntimeError(f"Unexpected effective {privilege} privilege on {table}")
        if table not in ALLOWED:
            if relation['columns']:
                raise RuntimeError(f"Unexpected column privilege on {table}")
    check(ALLOWED.issubset({r['name'] for r in relations}), "complete application schema and exact table/column allowlist, including PUBLIC")
    check(developer("SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace "
                    "WHERE n.nspname='public' AND has_function_privilege(current_user,p.oid,'EXECUTE')") == "0",
          "no executable application functions through PUBLIC or direct grants")
    check(developer("SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace "
                    "WHERE n.nspname='public' AND relkind='S' AND "
                    "has_sequence_privilege(current_user,c.oid,'USAGE,SELECT,UPDATE')") == "0", "no sequence privilege leakage")
    for table in ("LayoutTemplate", "LayoutRevision", "NewsAnnouncement"):
        check(int(developer(f'SELECT count(*) FROM "{table}"')) >= 1, f"synthetic {table} fixture readable")
    check(developer('BEGIN; INSERT INTO "NewsAnnouncement" (id,text,"updatedAt") '
                    "VALUES ('44444444-4444-4444-8444-444444444444','Permission test',now()); "
                    'UPDATE "NewsAnnouncement" SET text=\'Updated\' WHERE id=\'44444444-4444-4444-8444-444444444444\' RETURNING text; '
                    'DELETE FROM "NewsAnnouncement" WHERE id=\'44444444-4444-4444-8444-444444444444\' RETURNING text; ROLLBACK;') == "Updated\nUpdated",
          "actual developer INSERT, UPDATE, DELETE succeeds (rolled back)")
    for table in ("User", "Driver", "KycDocument", "Payout", "BankBeneficiary", "AdBalanceLedgerEntry",
                  "Session", "DeviceCredential", "PartnerClientCredential", "AdminMfa", "AdminRecoveryCode"):
        denied(f'SELECT * FROM "{table}" LIMIT 1', f"{table} SELECT rejected")
        denied(f'DELETE FROM "{table}" WHERE false', f"{table} write rejected")
    for sql, label in (("SET ROLE ooro_dev_owner", "owner impersonation rejected"),
                       ("ALTER ROLE ooro_dev SUPERUSER", "role escalation rejected"),
                       ("CREATE ROLE permission_probe", "role creation rejected"),
                       ("CREATE DATABASE permission_probe", "database creation rejected"),
                       ("CREATE TABLE public.permission_probe(id int)", "schema DDL rejected"),
                       ("CREATE TEMP TABLE permission_probe(id int)", "temporary DDL rejected"),
                       ('TRUNCATE "NewsAnnouncement"', "TRUNCATE rejected"),
                       ("SELECT * FROM pg_authid", "password hashes rejected"),
                       ("SELECT pg_read_file('/etc/passwd')", "server file read rejected"),
                       ("COPY (SELECT 1) TO PROGRAM 'true'", "server command execution rejected")):
        denied(sql, label)
    for database in ("postgres", "template1"):
        denied("SELECT 1", f"actual connection to {database} rejected", database)
    # A disposable local canary tests future production-named databases without contacting production.
    admin("CREATE DATABASE ooro_production_denial_probe")
    try:
        denied("SELECT 1", "actual connection to local production-named canary rejected", "ooro_production_denial_probe")
    finally:
        admin("DROP DATABASE ooro_production_denial_probe")
    # Defaults must protect newly migrated tables and functions too.
    admin("CREATE TABLE public.permission_future_probe(id int); "
          "CREATE FUNCTION public.permission_future_probe() RETURNS int LANGUAGE sql AS 'SELECT 1';")
    try:
        denied("SELECT * FROM public.permission_future_probe", "future table defaults deny access")
        denied("SELECT public.permission_future_probe()", "future function PUBLIC execute revoked")
    finally:
        admin("DROP TABLE public.permission_future_probe; DROP FUNCTION public.permission_future_probe();")
    print("PASS: isolated development verification complete; live staging/production and remote tunnel remain unverified")


def rotate():
    metadata()
    password = secrets.token_hex(32)
    expires = (datetime.now(timezone.utc) + timedelta(days=90)).isoformat()
    env_text, pgpass = credentials(password)
    private_file(STATE / "next.env", env_text)
    private_file(STATE / "next.pgpass", pgpass)
    admin(f"ALTER ROLE {ROLE} PASSWORD '{password}' VALID UNTIL '{expires}'; "
          f"SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename='{ROLE}';")
    check(developer("SELECT current_user", password_file=STATE / "next.pgpass") == ROLE, "new credential authenticates")
    try:
        developer("SELECT 1")
    except CommandError as error:
        check("28P01" in error.sqlstates, "previous credential rejected by password authentication")
    else:
        raise RuntimeError("Previous credential still works")
    (STATE / "next.env").replace(STATE / "developer.env")
    (STATE / "next.pgpass").replace(STATE / "developer.pgpass")
    record = json.loads((STATE / "access.json").read_text())
    record.update(expires=expires, delivery="rotation pending approved secure sharing")
    (STATE / "access.json").write_text(json.dumps(record, indent=2) + "\n")
    verify()


def revoke():
    admin(f"ALTER ROLE {ROLE} NOLOGIN PASSWORD NULL; REVOKE CONNECT ON DATABASE {DATABASE} FROM {ROLE}; "
          f"REVOKE ALL ON ALL TABLES IN SCHEMA public FROM {ROLE}; REVOKE ALL ON SCHEMA public FROM {ROLE}; "
          f"SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename='{ROLE}';")
    try:
        developer("SELECT 1")
    except CommandError as error:
        check(bool(error.sqlstates & {"28000", "28P01", "42501"}) and admin("SELECT 1") == "1",
              "revoked account cannot reconnect while server is healthy")
    else:
        raise RuntimeError("Revoked account can still connect")
    for name in ("developer.env", "developer.pgpass"):
        (STATE / name).unlink(missing_ok=True)
    record = json.loads((STATE / "access.json").read_text())
    record.update(revoked=datetime.now(timezone.utc).isoformat(), delivery="revoked; remove vault and network access")
    (STATE / "access.json").write_text(json.dumps(record, indent=2) + "\n")
    print("Revoke any delivered vault item and SSH/private-network access separately.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("provision", "verify", "rotate", "revoke"))
    args = parser.parse_args()
    try:
        {"provision": provision, "verify": verify, "rotate": rotate, "revoke": revoke}[args.action]()
    except (RuntimeError, OSError, ValueError, subprocess.TimeoutExpired) as error:
        # Never print exception text from external programs or credential files.
        message = str(error) if isinstance(error, RuntimeError) else type(error).__name__
        print(f"ERROR: {message}", file=sys.stderr)
        sys.exit(1)
