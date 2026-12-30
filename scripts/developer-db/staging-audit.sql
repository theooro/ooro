-- Read-only administrator audit after the staging identity/allowlist is approved.
-- psql -X -v ON_ERROR_STOP=1 -f scripts/developer-db/staging-audit.sql
-- Use a private service/password file, never a URL or password on the command line.
BEGIN READ ONLY;
SELECT current_database() AS database, 'ooro_dev'::regrole AS audited_role;
SELECT rolname, rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolinherit,
       rolreplication, rolbypassrls, rolconnlimit, rolvaliduntil
FROM pg_roles WHERE rolname = 'ooro_dev';
-- Include memberships reachable with SET ROLE even when NOINHERIT is set.
WITH RECURSIVE memberships AS (
  SELECT roleid FROM pg_auth_members WHERE member = 'ooro_dev'::regrole
  UNION
  SELECT m.roleid FROM pg_auth_members m JOIN memberships r ON m.member = r.roleid
)
SELECT r.rolname, r.rolsuper, r.rolcreatedb, r.rolcreaterole, r.rolreplication, r.rolbypassrls
FROM memberships m JOIN pg_roles r ON r.oid = m.roleid;
SELECT datname, has_database_privilege('ooro_dev', oid, 'CONNECT') AS connect,
       has_database_privilege('ooro_dev', oid, 'CREATE') AS create_objects,
       has_database_privilege('ooro_dev', oid, 'TEMP') AS temporary_objects,
       datdba = 'ooro_dev'::regrole AS owned
FROM pg_database;
SELECT nspname, has_schema_privilege('ooro_dev', oid, 'USAGE') AS usage,
       has_schema_privilege('ooro_dev', oid, 'CREATE') AS create_objects,
       nspowner = 'ooro_dev'::regrole AS owned
FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname <> 'information_schema';
SELECT n.nspname, c.relname, c.relkind, priv,
       has_table_privilege('ooro_dev', c.oid, priv) AS effective,
       c.relowner = 'ooro_dev'::regrole AS owned
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) priv
WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
  AND c.relkind IN ('r','p','v','m','f');
SELECT n.nspname, c.relname, a.attname, priv,
       has_column_privilege('ooro_dev', c.oid, a.attnum, priv) AS effective
FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES']) priv
WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
  AND c.relkind IN ('r','p','v','m','f') AND a.attnum > 0 AND NOT a.attisdropped;
SELECT n.nspname, c.relname,
       has_sequence_privilege('ooro_dev', c.oid, 'USAGE,SELECT,UPDATE') AS accessible
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind = 'S';
SELECT n.nspname, p.proname, p.prosecdef AS security_definer,
       has_function_privilege('ooro_dev', p.oid, 'EXECUTE') AS executable
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema';
-- PUBLIC is grantee OID 0. Inspect future grants as well as current objects.
SELECT pg_get_userbyid(d.defaclrole) AS owner, n.nspname, d.defaclobjtype,
       a.grantee, a.privilege_type, a.is_grantable
FROM pg_default_acl d LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace
CROSS JOIN LATERAL aclexplode(d.defaclacl) a;
ROLLBACK;
