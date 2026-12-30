-- Only for the dedicated synthetic cluster created by manage.py.
-- Never apply this policy to a shared/staging/production cluster.
REVOKE ALL ON DATABASE ooro_developer FROM PUBLIC;
REVOKE ALL ON DATABASE postgres, template1, template0 FROM PUBLIC;
GRANT CONNECT ON DATABASE ooro_developer TO ooro_dev;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO ooro_dev;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, ooro_dev;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, ooro_dev;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, ooro_dev;
ALTER DEFAULT PRIVILEGES FOR ROLE ooro_dev_owner IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE ooro_dev_owner IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC;
-- Schema-local revocation cannot subtract PostgreSQL's global PUBLIC EXECUTE default.
ALTER DEFAULT PRIVILEGES FOR ROLE ooro_dev_owner REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE ooro_dev_owner IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
-- Explicit UI-only allowlist. New application tables remain inaccessible.
GRANT SELECT, INSERT, UPDATE, DELETE ON public."LayoutTemplate", public."LayoutRevision", public."NewsAnnouncement" TO ooro_dev;
ALTER ROLE ooro_dev SET search_path = public, pg_catalog;
ALTER ROLE ooro_dev SET statement_timeout = '30s';
ALTER ROLE ooro_dev SET idle_in_transaction_session_timeout = '60s';
COMMENT ON ROLE ooro_dev IS 'Synthetic UI development access only';
