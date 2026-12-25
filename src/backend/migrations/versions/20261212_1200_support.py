"""BIZ-04 additive support intake storage."""

import sqlalchemy as sa
from alembic import op

revision = "20261212_1200_support"
down_revision = "20261211_1200_faculty_routing"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""CREATE TABLE support_windows (
    actor_id BINARY(16) NOT NULL,
    bucket VARCHAR(10) NOT NULL,
    hits JSON NOT NULL,
    CONSTRAINT pk_support_windows PRIMARY KEY (actor_id, bucket),
    CONSTRAINT fk_support_windows_actor_id_users FOREIGN KEY(actor_id) REFERENCES users (id)
)CHARSET=utf8mb4 ENGINE=InnoDB COLLATE utf8mb4_0900_ai_ci""")
    op.execute("""CREATE TABLE support_requests (
    owner_id BINARY(16) NOT NULL,
    submitted_faculty_id BINARY(16) NOT NULL,
    submitted_major_id BINARY(16) NOT NULL,
    faculty_name VARCHAR(150) NOT NULL,
    major_name VARCHAR(150) NOT NULL,
    title VARCHAR(120) NOT NULL,
    description VARCHAR(2000) NOT NULL,
    state VARCHAR(32) COLLATE utf8mb4_0900_bin NOT NULL,
    version BIGINT NOT NULL,
    staff_id BINARY(16),
    purpose_id BINARY(16),
    question VARCHAR(500),
    guidance VARCHAR(500),
    close_reason VARCHAR(500),
    closed_at DATETIME(6),
    routing_evidence JSON,
    id BINARY(16) NOT NULL,
    updated_at DATETIME(6) NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    CONSTRAINT pk_support_requests PRIMARY KEY (id),
    CONSTRAINT fk_support_requests_submitted_faculty_id_majors FOREIGN
        KEY(submitted_faculty_id, submitted_major_id) REFERENCES majors (faculty_id,
        id),
    CONSTRAINT ck_support_requests_state CHECK (state IN
        ('AWAITING_CLASSIFICATION','AWAITING_INFORMATION','CLASSIFIED','BOOKED','CLOSED')),
    CONSTRAINT ck_support_requests_version CHECK (version BETWEEN 1 AND 9007199254740991),
    CONSTRAINT ck_support_requests_reason CHECK ((state='CLOSED') = (close_reason IS NOT
        NULL) AND (state='CLOSED') = (closed_at IS NOT NULL) AND
        (state='AWAITING_INFORMATION') = (question IS NOT NULL)),
    CONSTRAINT ck_support_requests_assignment CHECK ((state IN ('CLASSIFIED','BOOKED'))
        = (purpose_id IS NOT NULL) AND (state IN ('CLASSIFIED','BOOKED')) = (staff_id IS
        NOT NULL) AND (state IN ('CLASSIFIED','BOOKED')) = (guidance IS NOT NULL) AND
        (state IN ('CLASSIFIED','BOOKED')) = (routing_evidence IS NOT NULL)),
    CONSTRAINT fk_support_requests_owner_id_users FOREIGN KEY(owner_id) REFERENCES users (id),
    CONSTRAINT fk_support_requests_staff_id_users FOREIGN KEY(staff_id) REFERENCES users (id),
    CONSTRAINT fk_support_requests_purpose_id_purposes FOREIGN KEY(purpose_id)
        REFERENCES purposes (id)
)CHARSET=utf8mb4 ENGINE=InnoDB COLLATE utf8mb4_0900_ai_ci""")
    op.execute("""CREATE INDEX ix_support_route ON support_requests (submitted_faculty_id,
        submitted_major_id, created_at DESC, id DESC)""")
    op.execute(
        """CREATE INDEX ix_support_state ON support_requests (state, created_at DESC, id DESC)"""
    )
    op.execute("""CREATE INDEX ix_support_queue ON support_requests (created_at DESC, id DESC)""")
    op.execute(
        """CREATE INDEX ix_support_owner ON support_requests (owner_id, created_at DESC, id DESC)"""
    )
    op.execute("""CREATE INDEX ix_support_filtered ON support_requests (state, submitted_faculty_id,
        submitted_major_id, created_at DESC, id DESC)""")
    op.execute("""CREATE TABLE support_decisions (
    support_request_id BINARY(16) NOT NULL,
    version BIGINT NOT NULL,
    actor_id BINARY(16) NOT NULL,
    actor_role VARCHAR(10) NOT NULL,
    action VARCHAR(32) COLLATE utf8mb4_0900_bin NOT NULL,
    from_state VARCHAR(32),
    to_state VARCHAR(32) NOT NULL,
    message VARCHAR(2000),
    evidence JSON,
    audit_event_id BINARY(16) NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    CONSTRAINT pk_support_decisions PRIMARY KEY (support_request_id, version),
    CONSTRAINT fk_support_decisions_support_request_id_support_requests FOREIGN
        KEY(support_request_id) REFERENCES support_requests (id),
    CONSTRAINT fk_support_decisions_actor_id_users FOREIGN KEY(actor_id) REFERENCES
        users (id),
    CONSTRAINT uq_support_decisions_audit_event_id UNIQUE (audit_event_id),
    CONSTRAINT fk_support_decisions_audit_event_id_audit_events FOREIGN
        KEY(audit_event_id) REFERENCES audit_events (id)
)CHARSET=utf8mb4 ENGINE=InnoDB COLLATE utf8mb4_0900_ai_ci""")
    op.execute("""CREATE TABLE support_receipts (
    actor_id BINARY(16) NOT NULL,
    intent_key BINARY(16) NOT NULL,
    operation VARCHAR(32) NOT NULL,
    fingerprint VARBINARY(32) NOT NULL,
    support_request_id BINARY(16) NOT NULL,
    result_version BIGINT NOT NULL,
    receipt JSON NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    CONSTRAINT pk_support_receipts PRIMARY KEY (actor_id, intent_key),
    CONSTRAINT fk_support_receipts_support_request_id_support_decisions FOREIGN
        KEY(support_request_id, result_version) REFERENCES support_decisions
        (support_request_id, version),
    CONSTRAINT fk_support_receipts_actor_id_users FOREIGN KEY(actor_id) REFERENCES users (id)
)CHARSET=utf8mb4 ENGINE=InnoDB COLLATE utf8mb4_0900_ai_ci""")
    op.execute("""ALTER TABLE appointments ADD support_request_id BINARY(16) NULL,
        ADD CONSTRAINT uq_appointments_support_request_id UNIQUE(support_request_id),
        ADD CONSTRAINT fk_appointments_support_request_id_support_requests FOREIGN
        KEY(support_request_id) REFERENCES support_requests(id)""")
    op.execute("""ALTER TABLE notifications MODIFY appointment_id BINARY(16) NULL,
        ADD support_request_id BINARY(16) NULL, ADD support_version BIGINT NULL,
        ADD CONSTRAINT fk_notifications_support_request_id_support_decisions FOREIGN
        KEY(support_request_id,support_version) REFERENCES
        support_decisions(support_request_id,version),
        ADD CONSTRAINT uq_notifications_support
        UNIQUE(support_request_id,support_version,recipient_id,event_type),
        ADD CONSTRAINT ck_notifications_target CHECK ((appointment_id IS NULL) =
        (support_request_id IS NOT NULL) AND (appointment_id IS NULL) = (support_version
        IS NOT NULL))""")


def check_downgrade():
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT 1 FROM support_requests)")):
        raise RuntimeError("Refusing to discard support history")


def downgrade():
    check_downgrade()
    op.execute("""ALTER TABLE notifications DROP CHECK ck_notifications_target,
        DROP FOREIGN KEY fk_notifications_support_request_id_support_decisions,
        DROP INDEX uq_notifications_support, DROP support_request_id, DROP support_version,
        MODIFY appointment_id BINARY(16) NOT NULL""")
    op.execute(
        "ALTER TABLE appointments DROP FOREIGN KEY "
        "fk_appointments_support_request_id_support_requests, "
        "DROP support_request_id"
    )
    for table in ("support_windows", "support_receipts", "support_decisions", "support_requests"):
        op.drop_table(table)
