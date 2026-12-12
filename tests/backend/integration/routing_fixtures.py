"""Explicit synthetic assignments for existing positive booking test graphs."""

from uuid import uuid4

from app.models import Faculty, Major, StaffFaculty, StaffScope, StudentAcademicProfile


async def assign_test_routing(db, *, students, staff_purposes):
    faculty_id, major_id = uuid4(), uuid4()
    db.add(Faculty(id=faculty_id, code="TEST-" + faculty_id.hex[:12], name="Test Faculty"))
    await db.flush()
    db.add(
        Major(
            id=major_id,
            faculty_id=faculty_id,
            code="TEST-" + major_id.hex[:12],
            name="Test Specialty",
        )
    )
    await db.flush()
    db.add_all(
        [
            StudentAcademicProfile(user_id=student, faculty_id=faculty_id, major_id=major_id)
            for student in students
        ]
    )
    db.add_all(
        [
            StaffFaculty(staff_id=staff, faculty_id=faculty_id)
            for staff in {staff for staff, _purpose in staff_purposes}
        ]
    )
    await db.flush()
    db.add_all(
        [
            StaffScope(staff_id=staff, faculty_id=faculty_id, major_id=major_id, purpose_id=purpose)
            for staff, purpose in staff_purposes
        ]
    )
    await db.flush()
    return faculty_id, major_id
