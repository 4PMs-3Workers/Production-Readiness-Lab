"""Path predicates shared by response middleware and outer error fallback."""

from starlette._utils import get_route_path
from starlette.types import Scope

CATALOG_PATHS = frozenset(
    {"/api/v1/purposes", "/api/v1/staff", "/api/v1/availability", "/api/v1/booking-context"}
)
APPOINTMENT_COLLECTION_PATH = "/api/v1/appointments"
NOTIFICATION_COLLECTION_PATH = "/api/v1/notifications"
STUDENT_PROFILE_PATH = "/api/v1/students/me"
STAFF_APPOINTMENT_PREFIX = "/api/v1/staff/me/appointments"
STAFF_CONTEXT_PATH = "/api/v1/staff/me/context"
STAFF_CONFIGURATION_PREFIXES = (
    "/api/v1/staff/me/rooms",
    "/api/v1/staff/me/purposes",
    "/api/v1/staff/me/unavailability",
    "/api/v1/staff/me/routing",
)
ADMIN_ACCOUNT_PREFIX = "/api/v1/admin/accounts"
ADMIN_PURPOSE_PREFIX = "/api/v1/admin/purposes"
ADMIN_BOOKING_CONFIGURATION_PATH = "/api/v1/admin/booking-configuration"


def is_student_profile_path(scope: Scope) -> bool:
    return scope["type"] == "http" and get_route_path(scope).rstrip("/") in {
        STUDENT_PROFILE_PATH,
        STUDENT_PROFILE_PATH + "/routing",
    }


def is_catalog_path(scope: Scope) -> bool:
    if scope["type"] != "http":
        return False
    path = get_route_path(scope).rstrip("/") or "/"
    return path in CATALOG_PATHS


def is_appointment_path(scope: Scope) -> bool:
    if scope["type"] != "http":
        return False
    path = get_route_path(scope).rstrip("/") or "/"
    return path == APPOINTMENT_COLLECTION_PATH or path.startswith(APPOINTMENT_COLLECTION_PATH + "/")


def is_notification_path(scope: Scope) -> bool:
    if scope["type"] != "http":
        return False
    path = get_route_path(scope).rstrip("/") or "/"
    return path == NOTIFICATION_COLLECTION_PATH or path.startswith(
        NOTIFICATION_COLLECTION_PATH + "/"
    )


def is_staff_appointment_path(scope: Scope) -> bool:
    if scope["type"] != "http":
        return False
    path = get_route_path(scope).rstrip("/") or "/"
    return path == STAFF_APPOINTMENT_PREFIX or path.startswith(STAFF_APPOINTMENT_PREFIX + "/")


def is_staff_configuration_path(scope: Scope) -> bool:
    if scope["type"] != "http":
        return False
    path = get_route_path(scope).rstrip("/") or "/"
    return any(
        path == prefix or path.startswith(prefix + "/") for prefix in STAFF_CONFIGURATION_PREFIXES
    )


def is_staff_context_path(scope: Scope) -> bool:
    return (
        scope["type"] == "http" and (get_route_path(scope).rstrip("/") or "/") == STAFF_CONTEXT_PATH
    )


def is_admin_account_path(scope: Scope) -> bool:
    if scope["type"] != "http":
        return False
    path = get_route_path(scope).rstrip("/") or "/"
    return path == ADMIN_ACCOUNT_PREFIX or path.startswith(ADMIN_ACCOUNT_PREFIX + "/")


def is_admin_booking_path(scope: Scope) -> bool:
    if scope["type"] != "http":
        return False
    path = get_route_path(scope).rstrip("/")
    if path == "/api/v1/admin/rooms":
        return True
    if path == "/api/v1/admin/routing" or path.startswith("/api/v1/admin/routing/"):
        return True
    return path in {ADMIN_PURPOSE_PREFIX, ADMIN_BOOKING_CONFIGURATION_PATH} or path.startswith(
        ADMIN_PURPOSE_PREFIX + "/"
    )


def is_support_path(scope: Scope) -> bool:
    if scope["type"] != "http":
        return False
    path = get_route_path(scope).rstrip("/")
    return any(
        path == p or path.startswith(p + "/")
        for p in (
            "/api/v1/support-requests",
            "/api/v1/admin/support-requests",
            "/api/v1/staff/me/support-requests",
        )
    )


def uses_private_api_middleware(scope: Scope) -> bool:
    return (
        is_support_path(scope)
        or is_catalog_path(scope)
        or is_appointment_path(scope)
        or is_notification_path(scope)
        or is_student_profile_path(scope)
        or is_staff_appointment_path(scope)
        or is_staff_configuration_path(scope)
        or is_staff_context_path(scope)
        or is_admin_account_path(scope)
        or is_admin_booking_path(scope)
    )


def requires_request_deadline(scope: Scope) -> bool:
    if scope["type"] != "http":
        return False
    method = scope["method"]
    return (
        is_support_path(scope)
        or ((is_catalog_path(scope) or is_student_profile_path(scope)) and method == "GET")
        or (is_appointment_path(scope) and method in {"GET", "POST"})
        or (is_notification_path(scope) and method in {"GET", "POST"})
        or (is_staff_appointment_path(scope) and method in {"GET", "POST", "PUT"})
        or (is_staff_configuration_path(scope) and method in {"GET", "PUT", "POST", "DELETE"})
        or (is_staff_context_path(scope) and method == "GET")
        or (is_admin_account_path(scope) and method in {"GET", "POST", "PATCH", "DELETE"})
        or (is_admin_booking_path(scope) and method in {"GET", "POST", "PUT"})
    )


def requires_private_response(scope: Scope) -> bool:
    if scope["type"] != "http":
        return False
    path = get_route_path(scope)
    return path.startswith("/api/v1/auth/") or uses_private_api_middleware(scope)
