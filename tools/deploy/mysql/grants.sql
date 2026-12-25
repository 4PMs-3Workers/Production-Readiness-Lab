-- Reapply exact privileges after explicit migration. No schema/global runtime DML:
-- adding a future table cannot silently grant mutation access to it.
REVOKE ALL PRIVILEGES, GRANT OPTION FROM 'prl_runtime'@'%';
REVOKE ALL PRIVILEGES, GRANT OPTION FROM 'prl_seed'@'%';
GRANT SELECT, INSERT, UPDATE ON prl.users TO 'prl_runtime'@'%';
GRANT SELECT, INSERT, UPDATE ON prl.sessions TO 'prl_runtime'@'%';
GRANT SELECT, INSERT ON prl.appointments TO 'prl_runtime'@'%';
GRANT UPDATE (starts_at, ends_at, location, status, proposal_version, cancelled_at, cancelled_by, cancel_reason, outcome_at, outcome_by, updated_at) ON prl.appointments TO 'prl_runtime'@'%';
GRANT SELECT, INSERT ON prl.support_requests TO 'prl_runtime'@'%';
GRANT UPDATE (state, version, staff_id, purpose_id, guidance, routing_evidence, question, close_reason, closed_at, updated_at) ON prl.support_requests TO 'prl_runtime'@'%';
GRANT SELECT, INSERT ON prl.support_decisions TO 'prl_runtime'@'%';
GRANT SELECT, INSERT ON prl.support_receipts TO 'prl_runtime'@'%';
GRANT SELECT, INSERT, UPDATE ON prl.support_windows TO 'prl_runtime'@'%';
GRANT SELECT, INSERT, UPDATE ON prl.change_proposals TO 'prl_runtime'@'%';
GRANT SELECT, INSERT, UPDATE ON prl.notifications TO 'prl_runtime'@'%';
GRANT SELECT, INSERT ON prl.audit_events TO 'prl_runtime'@'%';
GRANT SELECT, INSERT ON prl.purposes TO 'prl_runtime'@'%';
GRANT UPDATE (name, duration_minutes, requires_free_text, is_active, updated_at) ON prl.purposes TO 'prl_runtime'@'%';
GRANT SELECT ON prl.service_settings TO 'prl_runtime'@'%';
GRANT UPDATE (id) ON prl.service_settings TO 'prl_runtime'@'%';
GRANT UPDATE (timezone, start_step_minutes, booking_horizon_days, max_active_appointments, updated_at) ON prl.service_settings TO 'prl_runtime'@'%';
GRANT SELECT, INSERT, DELETE ON prl.service_hours TO 'prl_runtime'@'%';
GRANT SELECT, INSERT, UPDATE ON prl.staff_purposes TO 'prl_runtime'@'%';
GRANT SELECT, INSERT, DELETE ON prl.staff_unavailability TO 'prl_runtime'@'%';
GRANT SELECT, INSERT ON prl.users TO 'prl_seed'@'%';
GRANT SELECT, INSERT ON prl.purposes TO 'prl_seed'@'%';
GRANT SELECT, INSERT ON prl.staff_purposes TO 'prl_seed'@'%';
GRANT SELECT, INSERT ON prl.service_settings TO 'prl_seed'@'%';
GRANT SELECT, INSERT ON prl.service_hours TO 'prl_seed'@'%';
-- BIZ-03 managed routing: stable identities remain immutable, no runtime DDL.
GRANT SELECT, INSERT ON prl.faculties TO 'prl_runtime'@'%';
GRANT UPDATE (name, is_active, updated_at) ON prl.faculties TO 'prl_runtime'@'%';
GRANT SELECT, INSERT ON prl.majors TO 'prl_runtime'@'%';
GRANT UPDATE (name, is_active, updated_at) ON prl.majors TO 'prl_runtime'@'%';
GRANT SELECT, INSERT, DELETE ON prl.student_academic_profiles TO 'prl_runtime'@'%';
GRANT UPDATE (faculty_id, major_id, updated_at) ON prl.student_academic_profiles TO 'prl_runtime'@'%';
GRANT SELECT, INSERT ON prl.staff_faculties TO 'prl_runtime'@'%';
GRANT UPDATE (is_active, updated_at) ON prl.staff_faculties TO 'prl_runtime'@'%';
GRANT SELECT, INSERT ON prl.staff_scopes TO 'prl_runtime'@'%';
GRANT UPDATE (is_active, updated_at) ON prl.staff_scopes TO 'prl_runtime'@'%';
GRANT SELECT ON prl.routing_settings TO 'prl_runtime'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON prl.rooms TO 'prl_runtime'@'%';
GRANT UPDATE (revision) ON prl.routing_settings TO 'prl_runtime'@'%';
-- Release gate becomes readable only after every runtime/seed grant succeeds.
GRANT SELECT ON prl.alembic_version TO 'prl_runtime'@'%', 'prl_seed'@'%';
