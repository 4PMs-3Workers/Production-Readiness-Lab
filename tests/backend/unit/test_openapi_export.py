import os
import subprocess
import sys
from pathlib import Path

import pytest
import yaml

from app.factory import create_app


def test_cancellation_openapi_declares_required_csrf_and_origin_fallback(auth_settings):
    operation = create_app(auth_settings).openapi()["paths"][
        "/api/v1/appointments/{appointment_id}/cancel"
    ]["post"]
    parameters = {parameter["name"]: parameter for parameter in operation["parameters"]}
    assert "X-CSRF-Token" in parameters
    csrf = parameters["X-CSRF-Token"]
    assert csrf["in"] == "header"
    assert csrf["required"] is True
    assert "prl_csrf" in csrf["description"]
    assert parameters["Origin"]["required"] is False
    assert parameters["Referer"]["required"] is False
    assert "Referer" in parameters["Origin"]["description"]
    assert "Origin" in parameters["Referer"]["description"]
    assert "Origin or Referer" in operation["description"]
    assert "Origin takes precedence" in operation["description"]
    assert operation["requestBody"]["required"] is True


@pytest.mark.parametrize(
    "path,method",
    [
        ("/api/v1/admin/accounts", "post"),
        ("/api/v1/admin/accounts/{account_id}", "patch"),
        ("/api/v1/admin/accounts/{account_id}/password", "post"),
        ("/api/v1/admin/rooms", "post"),
        ("/api/v1/admin/purposes", "post"),
        ("/api/v1/admin/purposes/{purpose_id}", "put"),
        ("/api/v1/admin/booking-configuration", "put"),
        ("/api/v1/admin/routing/faculties/{faculty_id}", "put"),
        ("/api/v1/admin/routing/majors/{major_id}", "put"),
        ("/api/v1/admin/routing/students/{user_id}", "put"),
        ("/api/v1/admin/routing/staff/{user_id}", "put"),
    ],
)
def test_admin_mutations_openapi_declares_csrf_and_origin_fallback(auth_settings, path, method):
    operation = create_app(auth_settings).openapi()["paths"][path][method]
    parameters = {parameter["name"]: parameter for parameter in operation["parameters"]}

    csrf = parameters["X-CSRF-Token"]
    assert csrf["in"] == "header"
    assert csrf["required"] is True
    assert "prl_csrf" in csrf["description"]
    assert parameters["Origin"]["required"] is False
    assert parameters["Referer"]["required"] is False
    assert "Referer" in parameters["Origin"]["description"]
    assert "Origin" in parameters["Referer"]["description"]
    assert "Origin or Referer" in operation["description"]
    assert "Origin takes precedence" in operation["description"]


def test_openapi_export_is_deterministic_without_database(tmp_path):
    root = Path(__file__).resolve().parents[3]
    output = tmp_path / "openapi.yaml"
    env = dict(os.environ, DATABASE_URL="mysql+asyncmy://user:password@127.0.0.1:1/unavailable")
    command = [
        sys.executable,
        str(root / "tools/scripts/export_openapi.py"),
        "--output",
        str(output),
    ]
    subprocess.run(command, cwd=root, env=env, check=True, capture_output=True, text=True)
    first = output.read_bytes()
    subprocess.run(command, cwd=root, env=env, check=True, capture_output=True, text=True)
    assert output.read_bytes() == first
    document = yaml.safe_load(first)
    assert set(document["paths"]) == {
        "/health/live",
        "/health/ready",
        "/api/v1/auth/login",
        "/api/v1/auth/me",
        "/api/v1/auth/csrf",
        "/api/v1/auth/logout",
        "/api/v1/auth/password",
        "/api/v1/admin/accounts",
        "/api/v1/admin/accounts/{account_id}",
        "/api/v1/admin/accounts/{account_id}/restore",
        "/api/v1/admin/accounts/{account_id}/password",
        "/api/v1/admin/rooms",
        "/api/v1/staff/me/rooms",
        "/api/v1/admin/purposes",
        "/api/v1/admin/purposes/{purpose_id}",
        "/api/v1/admin/booking-configuration",
        "/api/v1/admin/routing",
        "/api/v1/admin/routing/faculties/{faculty_id}",
        "/api/v1/admin/routing/majors/{major_id}",
        "/api/v1/admin/routing/students/{user_id}",
        "/api/v1/admin/routing/staff/{user_id}",
        "/api/v1/staff/me/routing",
        "/api/v1/students/me/routing",
        "/api/v1/purposes",
        "/api/v1/staff",
        "/api/v1/availability",
        "/api/v1/appointments",
        "/api/v1/appointments/export",
        "/api/v1/appointments/{appointment_id}",
        "/api/v1/appointments/{appointment_id}/cancel",
        "/api/v1/booking-context",
        "/api/v1/staff/me/context",
        "/api/v1/students/me",
        "/api/v1/staff/me/appointments",
        "/api/v1/staff/me/appointments/{appointment_id}",
        "/api/v1/staff/me/appointments/{appointment_id}/location",
        "/api/v1/staff/me/appointments/{appointment_id}/cancel",
        "/api/v1/staff/me/appointments/{appointment_id}/outcome",
        "/api/v1/staff/me/appointments/{appointment_id}/change-proposals",
        "/api/v1/staff/me/purposes",
        "/api/v1/staff/me/purposes/{purpose_id}",
        "/api/v1/staff/me/unavailability",
        "/api/v1/staff/me/unavailability/{unavailability_id}",
        "/api/v1/appointments/{appointment_id}/change-proposals",
        "/api/v1/appointments/{appointment_id}/change-proposals/{proposal_id}/accept",
        "/api/v1/appointments/{appointment_id}/change-proposals/{proposal_id}/decline",
        "/api/v1/admin/support-requests",
        "/api/v1/admin/support-requests/{request_id}",
        "/api/v1/admin/support-requests/{request_id}/candidates",
        "/api/v1/admin/support-requests/{request_id}/classify",
        "/api/v1/admin/support-requests/{request_id}/close",
        "/api/v1/admin/support-requests/{request_id}/history",
        "/api/v1/admin/support-requests/{request_id}/request-information",
        "/api/v1/staff/me/support-requests/{request_id}",
        "/api/v1/support-requests",
        "/api/v1/support-requests/{request_id}",
        "/api/v1/support-requests/{request_id}/book",
        "/api/v1/support-requests/{request_id}/history",
        "/api/v1/support-requests/{request_id}/resubmit",
        "/api/v1/support-requests/{request_id}/slots",
        "/api/v1/support-requests/{request_id}/withdraw",
        "/api/v1/notifications",
        "/api/v1/notifications/{notification_id}/read",
    }
    staff_list = document["paths"]["/api/v1/staff/me/appointments"]["get"]
    password = document["paths"]["/api/v1/auth/password"]["post"]
    assert password["security"] == [{"prl_session": []}]
    assert "204" in password["responses"] and "content" not in password["responses"]["204"]
    csrf = next(p for p in password["parameters"] if p["name"] == "X-CSRF-Token")
    assert csrf["required"] is True
    secret_fields = document["components"]["schemas"]["PasswordChangeRequest"]["properties"]
    assert all(secret_fields[name]["writeOnly"] for name in ("current_password", "new_password"))
    assert secret_fields["new_password"]["minLength"] == 12
    room = document["paths"]["/api/v1/staff/me/appointments/{appointment_id}/location"]["put"]
    assert room["security"] == [{"prl_session": []}]
    assert "X-CSRF-Token" in {parameter["name"] for parameter in room["parameters"]}
    assert "APPOINTMENT_LOCATION_CONFLICT" in room["description"]
    assert room["responses"]["200"]["headers"]["Cache-Control"]
    export = document["paths"]["/api/v1/appointments/export"]["get"]
    assert export["security"] == [{"prl_session": []}]
    assert {p["name"] for p in export["parameters"]} == {"status"}
    assert set(export["responses"]["200"]["content"]) == {"text/csv"}
    assert "Content-Disposition" in export["responses"]["200"]["headers"]
    assert staff_list["security"] == [{"prl_session": []}]
    staff_parameters = {parameter["name"]: parameter for parameter in staff_list["parameters"]}
    assert {"page", "page_size", "status", "date"} <= staff_parameters.keys()
    outcome = document["paths"]["/api/v1/staff/me/appointments/{appointment_id}/outcome"]["post"]
    assert "APPOINTMENT_NOT_ENDED" in outcome["description"]
    assert "X-CSRF-Token" in {parameter["name"] for parameter in outcome["parameters"]}
    schemes = document["components"]["securitySchemes"]
    assert any(
        s["type"] == "apiKey" and s["in"] == "cookie" and s["name"] == "prl_session"
        for s in schemes.values()
    )
    for path in (
        "/api/v1/auth/login",
        "/api/v1/auth/me",
        "/api/v1/auth/csrf",
        "/api/v1/auth/logout",
    ):
        method = "get" if path.endswith(("/me", "/csrf")) else "post"
        assert "ErrorResponse" in str(document["paths"][path][method]["responses"])
    for path in ("/api/v1/purposes", "/api/v1/staff"):
        operation = document["paths"][path]["get"]
        assert operation["security"] == [{"prl_session": []}]
        assert "ErrorResponse" in str(operation["responses"])
        parameters = {parameter["name"]: parameter for parameter in operation["parameters"]}
        assert {"page", "page_size"} <= parameters.keys()
        page = parameters["page"]["schema"]
        page_size = parameters["page_size"]["schema"]
        assert page["default"] == 1
        assert page["minimum"] == 1
        assert page_size["default"] == 20
        assert page_size["minimum"] == 1
        assert page_size["maximum"] == 100
        if path.endswith("/staff"):
            purpose_id = next(p for p in operation["parameters"] if p["name"] == "purpose_id")
            assert purpose_id["schema"]["format"] == "uuid"
        response_schema = operation["responses"]["200"]["content"]["application/json"]["schema"]
        assert (
            response_schema["$ref"].endswith("PageResponse_PurposeItem_")
            if path.endswith("/purposes")
            else response_schema["$ref"].endswith("PageResponse_StaffItem_")
        )
        for status in ("401", "403", "404", "422", "500", "503"):
            assert {"Cache-Control", "X-Error-Class", "X-Request-ID"} <= set(
                operation["responses"][status]["headers"]
            )
    availability = document["paths"]["/api/v1/availability"]["get"]
    assert availability["security"] == [{"prl_session": []}]
    availability_parameters = {
        parameter["name"]: parameter for parameter in availability["parameters"]
    }
    assert set(availability_parameters) == {"purpose_id", "staff_id", "date"}
    assert availability_parameters["purpose_id"]["required"] is True
    assert availability_parameters["staff_id"]["required"] is True
    assert availability_parameters["date"]["required"] is True
    assert availability_parameters["purpose_id"]["schema"]["format"] == "uuid"
    assert availability_parameters["staff_id"]["schema"]["format"] == "uuid"
    assert availability_parameters["date"]["schema"]["format"] == "date"
    availability_schema_ref = availability["responses"]["200"]["content"]["application/json"][
        "schema"
    ]["$ref"]
    assert availability_schema_ref.endswith("AvailabilityResponse")
    schemas = document["components"]["schemas"]
    assert set(schemas["StaffItem"]["properties"]) == {
        "id",
        "name",
        "faculty_id",
        "faculty_name",
        "major_id",
        "major_name",
    }
    for path in ("/api/v1/staff/me/routing", "/api/v1/students/me/routing"):
        assert set(document["paths"][path]) == {"get"}
        assert document["paths"][path]["get"]["security"] == [{"prl_session": []}]
    availability_schema = schemas[availability_schema_ref.rsplit("/", 1)[-1]]
    assert set(availability_schema["properties"]) == {
        "date",
        "timezone",
        "configuration_revision",
        "slots",
    }
    assert availability_schema["properties"]["date"]["format"] == "date"
    revision_ref = availability_schema["properties"]["configuration_revision"]["$ref"]
    assert schemas[revision_ref.rsplit("/", 1)[-1]]["format"] == "date-time"
    slot_schema_ref = availability_schema["properties"]["slots"]["items"]["$ref"]
    slot_schema = schemas[slot_schema_ref.rsplit("/", 1)[-1]]
    assert set(slot_schema["properties"]) == {"starts_at", "ends_at"}
    for property_name in ("starts_at", "ends_at"):
        timestamp_ref = slot_schema["properties"][property_name]["$ref"]
        timestamp_schema = schemas[timestamp_ref.rsplit("/", 1)[-1]]
        assert timestamp_schema["format"] == "date-time"
    booking_context = document["paths"]["/api/v1/booking-context"]["get"]
    booking_context_ref = booking_context["responses"]["200"]["content"]["application/json"][
        "schema"
    ]["$ref"]
    booking_context_schema = schemas[booking_context_ref.rsplit("/", 1)[-1]]
    assert set(booking_context_schema["properties"]) == {
        "timezone",
        "business_date",
        "min_booking_date",
        "max_booking_date",
        "service_weekdays",
        "configuration_revision",
    }
    service_weekdays = booking_context_schema["properties"]["service_weekdays"]
    assert service_weekdays["items"]["minimum"] == 1
    assert service_weekdays["items"]["maximum"] == 7
    context_revision_ref = booking_context_schema["properties"]["configuration_revision"]["$ref"]
    assert schemas[context_revision_ref.rsplit("/", 1)[-1]]["format"] == "date-time"
    assert "student_id" not in availability_parameters
    assert not {"slot_id", "student_id", "other_reason"} & set(schemas)
    for status in ("401", "403", "404", "409", "422", "500", "503"):
        response = availability["responses"][status]
        assert "ErrorResponse" in str(response["content"])
        assert {"Cache-Control", "X-Error-Class", "X-Request-ID"} <= set(response["headers"])
    appointments = document["paths"]["/api/v1/appointments"]["post"]
    assert appointments["security"] == [{"prl_session": []}]
    appointment_parameters = {p["name"]: p for p in appointments["parameters"]}
    assert appointment_parameters["Idempotency-Key"]["in"] == "header"
    assert appointment_parameters["Idempotency-Key"]["required"] is True
    assert appointment_parameters["Idempotency-Key"]["schema"]["maxLength"] == 128
    assert appointment_parameters["Idempotency-Key"]["schema"]["pattern"] == r"\S"
    assert appointment_parameters["X-CSRF-Token"]["required"] is True
    assert "prl_csrf" in appointment_parameters["X-CSRF-Token"]["description"]
    assert appointment_parameters["Origin"]["required"] is False
    assert appointment_parameters["Referer"]["required"] is False
    assert "Origin or Referer" in appointments["description"]
    assert "Origin takes precedence" in appointments["description"]
    assert "Referer" in appointment_parameters["Origin"]["description"]
    assert "Origin" in appointment_parameters["Referer"]["description"]
    assert appointments["requestBody"]["required"] is True
    assert "student_id" not in str(appointments["requestBody"])
    for status in ("200", "201"):
        assert appointments["responses"][status]["content"]["application/json"]["schema"][
            "$ref"
        ].endswith("AppointmentCreateResponse")
    for status in ("401", "403", "404", "409", "422", "500", "503"):
        response = appointments["responses"][status]
        assert "ErrorResponse" in str(response["content"])
        assert {"Cache-Control", "X-Error-Class", "X-Request-ID"} <= set(response["headers"])
    detail = document["paths"]["/api/v1/appointments/{appointment_id}"]["get"]
    assert detail["security"] == [{"prl_session": []}]
    detail_parameters = {p["name"]: p for p in detail["parameters"]}
    assert detail_parameters["appointment_id"]["required"] is True
    assert detail_parameters["appointment_id"]["schema"]["format"] == "uuid"
    detail_schema_ref = detail["responses"]["200"]["content"]["application/json"]["schema"]["$ref"]
    assert detail_schema_ref.endswith("AppointmentDetailResponse")
    detail_schema = schemas[detail_schema_ref.rsplit("/", 1)[-1]]
    assert set(detail_schema["properties"]) == {
        "id",
        "purpose_id",
        "purpose_code",
        "purpose_name",
        "staff_id",
        "staff_name",
        "duration_minutes",
        "starts_at",
        "ends_at",
        "description",
        "location",
        "status",
        "created_at",
        "cancelled_at",
        "cancel_reason",
    }
    assert "creation_request_hash" not in str(schemas)
    for status in ("401", "403", "404", "422", "500", "503"):
        response = detail["responses"][status]
        assert "ErrorResponse" in str(response["content"])
        assert {"Cache-Control", "X-Error-Class", "X-Request-ID"} <= set(response["headers"])
    assert "Retry-After" in str(document["paths"]["/api/v1/auth/login"]["post"]["responses"]["429"])
    assert "200" in document["paths"]["/health/live"]["get"]["responses"]
    assert "503" in document["paths"]["/health/ready"]["get"]["responses"]
    assert "ErrorResponse" in document["components"]["schemas"]
    for path, statuses in {"/health/live": ("500",), "/health/ready": ("500", "503")}.items():
        for status in statuses:
            headers = document["paths"][path]["get"]["responses"][status]["headers"]
            assert "X-Error-Class" in headers


def test_staff_configuration_openapi_documents_roles_headers_filters_and_replay(auth_settings):
    document = create_app(auth_settings).openapi()
    paths = document["paths"]
    for path, methods in {
        "/api/v1/staff/me/context": ("get",),
        "/api/v1/staff/me/purposes": ("get",),
        "/api/v1/staff/me/purposes/{purpose_id}": ("put",),
        "/api/v1/staff/me/unavailability": ("get", "post"),
        "/api/v1/staff/me/unavailability/{unavailability_id}": ("delete",),
    }.items():
        for method in methods:
            operation = paths[path][method]
            assert operation["security"] == [{"prl_session": []}]
            parameters = {item["name"]: item for item in operation.get("parameters", [])}
            if method == "get":
                assert "X-CSRF-Token" not in parameters
                if path != "/api/v1/staff/me/context":
                    assert {"page", "page_size"} <= parameters.keys()
            else:
                assert parameters["X-CSRF-Token"]["required"]
                assert "Origin" in parameters and "Referer" in parameters
            for response in operation["responses"].values():
                assert {"X-Request-ID", "Cache-Control"} <= response["headers"].keys()
    periods = paths["/api/v1/staff/me/unavailability"]
    assert {"from", "to"} <= {item["name"] for item in periods["get"]["parameters"]}
    assert {"200", "201", "409", "503"} <= periods["post"]["responses"].keys()
    assert "before conflict checks" in periods["post"]["description"]
    assert document["components"]["schemas"]["StaffPurposeRequest"]["additionalProperties"] is False

    context = paths["/api/v1/staff/me/context"]["get"]
    assert context["security"] == [{"prl_session": []}]
    context_schema = context["responses"]["200"]["content"]["application/json"]["schema"]
    assert context_schema["$ref"].endswith("StaffContextResponse")
    assert set(document["components"]["schemas"]["StaffContextResponse"]["properties"]) == {
        "timezone",
        "business_date",
    }


def test_openapi_export_ignores_invalid_runtime_environment(tmp_path):
    root = Path(__file__).resolve().parents[3]
    output = tmp_path / "openapi.yaml"
    env = dict(
        os.environ,
        TRUSTED_GATEWAY_CIDRS="not-a-cidr",
        ENVIRONMENT="production",
        COOKIE_SECURE="false",
        READINESS_TIMEOUT_SECONDS="inf",
    )
    result = subprocess.run(
        [sys.executable, str(root / "tools/scripts/export_openapi.py"), "--output", str(output)],
        cwd=root,
        env=env,
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, result.stderr
    assert yaml.safe_load(output.read_text(encoding="utf-8"))["paths"]
