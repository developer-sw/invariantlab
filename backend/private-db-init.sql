-- The PostgreSQL image executes this once for a fresh private volume.
\getenv runtime_password INVARIANTLAB_RUNTIME_PASSWORD
CREATE ROLE invariantlab LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD :'runtime_password';
REVOKE ALL ON DATABASE invariantlab_private FROM PUBLIC;
GRANT CONNECT ON DATABASE invariantlab_private TO invariantlab;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO invariantlab;
