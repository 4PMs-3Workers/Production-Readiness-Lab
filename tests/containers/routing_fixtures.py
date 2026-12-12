"""Explicit routing for fresh, test-owned Compose/recovery seed databases only.

This is fixture setup, not a seed extension, backfill or production fallback.
Core seed rows and audit counts stay unchanged. Unknown/existing targets fail
their FK/unique constraints instead of being adopted or overwritten.
"""

from app.demo.data import seed_id


def routing_statements() -> tuple[str, ...]:
    def binary(table, key):
        return "X'" + seed_id(table, key).hex + "'"

    faculty = binary("acceptance-routing", "faculty")
    major = binary("acceptance-routing", "major")
    staff = binary("users", "ha.le@demo.example.invalid")
    purpose = binary("purposes", "CAREER_INTERNSHIP")
    scope = binary("acceptance-routing", "scope")
    return (
        "INSERT INTO faculties (id,code,name,is_active,updated_at) "
        f"VALUES ({faculty},'ACCEPTANCE-F','Fictional Acceptance Faculty',1,UTC_TIMESTAMP(6))",
        "INSERT INTO majors (id,faculty_id,code,name,is_active,updated_at) "
        f"VALUES ({major},{faculty},'ACCEPTANCE-M',"
        "'Fictional Acceptance Major',1,UTC_TIMESTAMP(6))",
        *(
            "INSERT INTO student_academic_profiles (user_id,faculty_id,major_id,updated_at) "
            f"VALUES ({binary('users', email)},{faculty},{major},UTC_TIMESTAMP(6))"
            for email in ("nhien.nguyen@demo.example.invalid", "linh.tran@demo.example.invalid")
        ),
        "INSERT INTO staff_faculties (staff_id,faculty_id,is_active,updated_at) "
        f"VALUES ({staff},{faculty},1,UTC_TIMESTAMP(6))",
        "INSERT INTO staff_scopes "
        "(id,staff_id,faculty_id,major_id,purpose_id,is_active,updated_at) "
        f"VALUES ({scope},{staff},{faculty},{major},{purpose},1,UTC_TIMESTAMP(6))",
    )


def routing_sql() -> str:
    return "START TRANSACTION;\n" + ";\n".join(routing_statements()) + ";\nCOMMIT;"
