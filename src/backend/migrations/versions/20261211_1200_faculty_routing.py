"""Add reviewed normalized routing without guessing any legacy affiliation."""

import sqlalchemy as sa
from alembic import op

revision = "20261211_1200_faculty_routing"
down_revision = "20261127_1200_quota_acct_merge"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
CREATE TABLE faculties (
    code VARCHAR(50) COLLATE utf8mb4_0900_bin NOT NULL,
    name VARCHAR(150) NOT NULL,
    is_active BOOL NOT NULL DEFAULT 1,
    id BINARY(16) NOT NULL,
    updated_at DATETIME(6) NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    CONSTRAINT pk_faculties PRIMARY KEY (id),
    CONSTRAINT ck_faculties_code_not_empty CHECK (CHAR_LENGTH(TRIM(code)) > 0),
    CONSTRAINT ck_faculties_name_not_empty CHECK (CHAR_LENGTH(TRIM(name)) > 0),
    CONSTRAINT ck_faculties_is_active CHECK (is_active IN (0, 1)),
    CONSTRAINT uq_faculties_code UNIQUE (code)
)CHARSET=utf8mb4 ENGINE=InnoDB COLLATE utf8mb4_0900_ai_ci
    """)
    op.execute("""
CREATE TABLE routing_settings (
    id SMALLINT NOT NULL,
    revision BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT pk_routing_settings PRIMARY KEY (id),
    CONSTRAINT ck_routing_settings_singleton CHECK (id = 1),
    CONSTRAINT ck_routing_settings_revision CHECK (revision BETWEEN 0 AND 9007199254740991)
)CHARSET=utf8mb4 ENGINE=InnoDB COLLATE utf8mb4_0900_ai_ci
    """)
    op.execute("""
CREATE TABLE majors (
    faculty_id BINARY(16) NOT NULL,
    code VARCHAR(50) COLLATE utf8mb4_0900_bin NOT NULL,
    name VARCHAR(150) NOT NULL,
    is_active BOOL NOT NULL DEFAULT 1,
    id BINARY(16) NOT NULL,
    updated_at DATETIME(6) NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    CONSTRAINT pk_majors PRIMARY KEY (id),
    CONSTRAINT uq_majors_faculty_id UNIQUE (faculty_id, id),
    CONSTRAINT ck_majors_code_not_empty CHECK (CHAR_LENGTH(TRIM(code)) > 0),
    CONSTRAINT ck_majors_name_not_empty CHECK (CHAR_LENGTH(TRIM(name)) > 0),
    CONSTRAINT ck_majors_is_active CHECK (is_active IN (0, 1)),
    CONSTRAINT fk_majors_faculty_id_faculties FOREIGN KEY(faculty_id) REFERENCES faculties (id)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT uq_majors_code UNIQUE (code)
)CHARSET=utf8mb4 ENGINE=InnoDB COLLATE utf8mb4_0900_ai_ci
    """)
    op.execute("""
CREATE TABLE staff_faculties (
    staff_id BINARY(16) NOT NULL,
    faculty_id BINARY(16) NOT NULL,
    is_active BOOL NOT NULL DEFAULT 1,
    updated_at DATETIME(6) NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    CONSTRAINT pk_staff_faculties PRIMARY KEY (staff_id, faculty_id),
    CONSTRAINT ck_staff_faculties_is_active CHECK (is_active IN (0, 1)),
    CONSTRAINT fk_staff_faculties_staff_id_users FOREIGN KEY(staff_id) REFERENCES users (id) ON
    DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT fk_staff_faculties_faculty_id_faculties FOREIGN KEY(faculty_id) REFERENCES
    faculties (id) ON DELETE RESTRICT ON UPDATE RESTRICT
)CHARSET=utf8mb4 ENGINE=InnoDB COLLATE utf8mb4_0900_ai_ci
    """)
    op.execute("""
CREATE TABLE staff_scopes (
    staff_id BINARY(16) NOT NULL,
    faculty_id BINARY(16) NOT NULL,
    major_id BINARY(16) NOT NULL,
    purpose_id BINARY(16) NOT NULL,
    is_active BOOL NOT NULL DEFAULT 1,
    id BINARY(16) NOT NULL,
    updated_at DATETIME(6) NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    CONSTRAINT pk_staff_scopes PRIMARY KEY (id),
    CONSTRAINT fk_staff_scopes_staff_id_staff_faculties FOREIGN KEY(staff_id, faculty_id)
    REFERENCES staff_faculties (staff_id, faculty_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT fk_staff_scopes_faculty_id_majors FOREIGN KEY(faculty_id, major_id) REFERENCES
    majors (faculty_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT fk_staff_scopes_staff_id_staff_purposes FOREIGN KEY(staff_id, purpose_id)
    REFERENCES staff_purposes (staff_id, purpose_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT uq_staff_scopes_assignment UNIQUE (staff_id, faculty_id, major_id, purpose_id),
    CONSTRAINT ck_staff_scopes_is_active CHECK (is_active IN (0, 1))
)CHARSET=utf8mb4 ENGINE=InnoDB COLLATE utf8mb4_0900_ai_ci
    """)
    op.execute(
        "CREATE INDEX ix_staff_scopes_lookup ON staff_scopes "
        "(faculty_id, major_id, purpose_id, is_active, staff_id)"
    )
    op.execute("CREATE INDEX ix_staff_scopes_staff_purpose ON staff_scopes (staff_id, purpose_id)")
    op.execute("""
CREATE TABLE student_academic_profiles (
    user_id BINARY(16) NOT NULL,
    faculty_id BINARY(16) NOT NULL,
    major_id BINARY(16) NOT NULL,
    updated_at DATETIME(6) NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    CONSTRAINT pk_student_academic_profiles PRIMARY KEY (user_id),
    CONSTRAINT fk_student_academic_profiles_faculty_id_majors FOREIGN KEY(faculty_id, major_id)
    REFERENCES majors (faculty_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT fk_student_academic_profiles_user_id_users FOREIGN KEY(user_id) REFERENCES users
    (id) ON DELETE RESTRICT ON UPDATE RESTRICT
)CHARSET=utf8mb4 ENGINE=InnoDB COLLATE utf8mb4_0900_ai_ci
    """)
    op.execute(
        "CREATE INDEX ix_student_academic_profiles_major "
        "ON student_academic_profiles (faculty_id, major_id)"
    )
    op.execute("INSERT INTO routing_settings (id, revision) VALUES (1, 0)")
    op.add_column("appointments", sa.Column("routing_snapshot", sa.JSON(), nullable=True))


def check_downgrade() -> None:
    connection = op.get_bind()
    for table in [
        "faculties",
        "majors",
        "staff_faculties",
        "staff_scopes",
        "student_academic_profiles",
    ]:
        if connection.scalar(sa.text(f"SELECT EXISTS (SELECT 1 FROM `{table}`)")):
            raise RuntimeError("Cannot downgrade: routing configuration would be lost")
    if connection.scalar(sa.text("SELECT revision FROM routing_settings WHERE id = 1")) != 0:
        raise RuntimeError("Cannot downgrade: routing revision history would be lost")
    if connection.scalar(
        sa.text("SELECT EXISTS (SELECT 1 FROM appointments WHERE routing_snapshot IS NOT NULL)")
    ):
        raise RuntimeError("Cannot downgrade: routing history would be lost")


def downgrade() -> None:
    check_downgrade()
    op.drop_column("appointments", "routing_snapshot")
    op.drop_table("student_academic_profiles")
    op.drop_table("staff_scopes")
    op.drop_table("staff_faculties")
    op.drop_table("majors")
    op.drop_table("routing_settings")
    op.drop_table("faculties")
