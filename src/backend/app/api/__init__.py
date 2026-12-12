"""HTTP API contracts."""

from fastapi import APIRouter

API_V1_PREFIX = "/api/v1"
api_v1_router = APIRouter(prefix=API_V1_PREFIX)


def _register_auth() -> None:
    from app.api.auth import router

    api_v1_router.include_router(router)


_register_auth()


def _register_admin_accounts() -> None:
    from app.api.admin_accounts import router

    api_v1_router.include_router(router)


_register_admin_accounts()


def _register_admin_booking_configuration() -> None:
    from app.api.admin_booking_configuration import router

    api_v1_router.include_router(router)


_register_admin_booking_configuration()


def _register_catalog() -> None:
    from app.api.catalog import router

    api_v1_router.include_router(router)


_register_catalog()


def _register_availability() -> None:
    from app.api.availability import router

    api_v1_router.include_router(router)


_register_availability()


def _register_appointments() -> None:
    from app.api.appointments import router

    api_v1_router.include_router(router)


_register_appointments()


def _register_student_profile() -> None:
    from app.api.student_profile import router

    api_v1_router.include_router(router)


_register_student_profile()


def _register_staff_appointments() -> None:
    from app.api.staff_appointments import router

    api_v1_router.include_router(router)


_register_staff_appointments()


def _register_change_proposals() -> None:
    from app.api.change_proposals import router

    api_v1_router.include_router(router)


_register_change_proposals()


def _register_staff_availability() -> None:
    from app.api.staff_availability import router

    api_v1_router.include_router(router)


_register_staff_availability()


def _register_staff_context() -> None:
    from app.api.staff_context import router

    api_v1_router.include_router(router)


_register_staff_context()


def _register_notifications() -> None:
    from app.api.notifications import router

    api_v1_router.include_router(router)


_register_notifications()


def _register_routing() -> None:
    from app.api.routing import router

    api_v1_router.include_router(router)


_register_routing()


def _register_support() -> None:
    from app.api.support import router

    api_v1_router.include_router(router)


_register_support()
