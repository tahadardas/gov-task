\set ON_ERROR_STOP on
CREATE ROLE rt_api NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE test_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT rt_api TO test_runtime;
\i src/Server/TaskManagement.Api/Database/Migrations/001_initial.sql
\i src/Server/TaskManagement.Api/Database/Migrations/002_security.sql
\i src/Server/TaskManagement.Api/Database/Migrations/003_runtime_services.sql
\i src/Server/TaskManagement.Api/Database/Migrations/004_channel_permissions.sql
\i src/Server/TaskManagement.Api/Database/Migrations/005_integrity_audit.sql
\i src/Server/TaskManagement.Api/Database/Migrations/006_membership_transport.sql
\i src/Server/TaskManagement.Api/Database/Migrations/007_service_fixes.sql
\i src/Server/TaskManagement.Api/Database/Migrations/008_metadata_page_index.sql
\i src/Server/TaskManagement.Api/Database/Migrations/009_packet_outbox.sql
\i src/Server/TaskManagement.Api/Database/Migrations/010_backup_rls.sql
\i src/Server/TaskManagement.Api/Database/Migrations/011_financial_permissions.sql
\i src/Server/TaskManagement.Api/Database/Migrations/012_identity_audit.sql
CREATE ROLE test_identity LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT rt_identity TO test_identity;
CREATE ROLE test_scheduler LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT rt_scheduler TO test_scheduler;
