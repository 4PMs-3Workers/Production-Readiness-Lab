"""Configuration errors must fail startup without disclosing supplied values."""

import pytest

from app.core.config import ConfigurationError, Settings, load_settings

VALID = {
    "DATABASE_URL": "mysql+asyncmy://user:password@localhost:3306/prl",
    "APPLICATION_ORIGIN": "http://localhost:3000",
    "COOKIE_SECRET": "cookie-secret",
    "CSRF_SECRET": "csrf-secret",
    "ACCEPTED_SCHEMA_REVISIONS": "a1b2c3d4e5f6",
}


def test_settings_accept_initial_revision_and_empty_gateway_list():
    settings = Settings.model_validate(VALID)
    assert settings.accepted_schema_revisions == frozenset({"a1b2c3d4e5f6"})
    assert settings.trusted_gateway_cidrs == ()
    assert settings.readiness_timeout_seconds == 2


def test_settings_accepts_revision_ids_with_underscores():
    revision = "20261016_1200_audit_reqid128"
    settings = Settings.model_validate({**VALID, "ACCEPTED_SCHEMA_REVISIONS": revision})
    assert settings.accepted_schema_revisions == frozenset({revision})


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("DATABASE_URL", "sqlite:///tmp.db"),
        ("APPLICATION_ORIGIN", "https://example.com/path"),
        ("COOKIE_SECRET", "   "),
        ("CSRF_SECRET", ""),
        ("ACCEPTED_SCHEMA_REVISIONS", " "),
        ("ACCEPTED_SCHEMA_REVISIONS", "revision-with-dash"),
        ("TRUSTED_GATEWAY_CIDRS", "not-a-cidr"),
        ("DB_POOL_SIZE", 0),
        ("DB_MAX_OVERFLOW", -1),
        ("READINESS_TIMEOUT_SECONDS", 0),
        ("DB_QUERY_TIMEOUT_SECONDS", -1),
        ("API_MAX_BODY_BYTES", 0),
        ("API_MAX_BODY_BYTES", -1),
    ],
)
def test_settings_reject_invalid_values(field, value):
    with pytest.raises(ValueError):
        Settings.model_validate({**VALID, field: value})


def test_missing_required_secret_is_rejected(monkeypatch):
    monkeypatch.delenv("COOKIE_SECRET", raising=False)
    monkeypatch.setitem(Settings.model_config, "env_file", None)
    values = {name: value for name, value in VALID.items() if name != "COOKIE_SECRET"}
    with pytest.raises(ValueError):
        Settings.model_validate(values)


def test_api_body_limit_loads_from_environment(monkeypatch):
    monkeypatch.setenv("API_MAX_BODY_BYTES", "12345")
    assert Settings.model_validate(VALID).api_max_body_bytes == 12345


def test_startup_configuration_error_does_not_echo_password(monkeypatch):
    for name, value in VALID.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setenv("DATABASE_URL", "mysql+asyncmy://user:supersecret@localhost:3306/prl")
    monkeypatch.setenv("APPLICATION_ORIGIN", "https://example.com/private-path")
    with pytest.raises(ConfigurationError) as error:
        load_settings()
    assert "supersecret" not in str(error.value)
    assert "private-path" not in str(error.value)


@pytest.mark.parametrize(
    "changes",
    [
        {"ENVIRONMENT": "production", "COOKIE_SECURE": False},
        {"ENVIRONMENT": "demo", "APPLICATION_ORIGIN": "http://example.com"},
        {"COOKIE_SAMESITE": "none", "COOKIE_SECURE": False},
        {"COOKIE_DOMAIN": "https://example.com"},
    ],
)
def test_cookie_policy_rejects_insecure_or_malformed_values(changes):
    with pytest.raises(ValueError):
        Settings.model_validate({**VALID, **changes})


def test_startup_reports_invalid_cross_field_policy_without_leaking_values(monkeypatch):
    for name, value in VALID.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("COOKIE_SECURE", "false")
    with pytest.raises(ConfigurationError) as error:
        load_settings()
    assert "policy" in str(error.value)
    assert "cookie-secret" not in str(error.value)


@pytest.mark.parametrize(
    "field",
    [
        "DB_CONNECT_TIMEOUT_SECONDS",
        "DB_POOL_TIMEOUT_SECONDS",
        "DB_QUERY_TIMEOUT_SECONDS",
        "DB_LOCK_TIMEOUT_SECONDS",
        "REQUEST_TIMEOUT_SECONDS",
        "READINESS_TIMEOUT_SECONDS",
        "WORKER_POLL_INTERVAL_SECONDS",
        "WORKER_GRACE_SECONDS",
        "WORKER_HEARTBEAT_INTERVAL_SECONDS",
    ],
)
@pytest.mark.parametrize("value", ["inf", "1e1000"])
def test_timeout_must_be_finite(field, value):
    with pytest.raises(ValueError):
        Settings.model_validate({**VALID, field: value})


def test_malformed_database_url_is_reported_without_echoing_value(monkeypatch):
    for name, value in VALID.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setenv("DATABASE_URL", "sentinel-password")
    with pytest.raises(ConfigurationError) as error:
        load_settings()
    assert "DATABASE_URL" in str(error.value)
    assert "sentinel-password" not in str(error.value)


@pytest.mark.parametrize(
    "origin",
    [
        "https://exa mple.com",
        "https://example.com\n",
        "https://example.com\\evil",
        "https://-example.com",
        "https://example..com",
        "http://localhost:3000?",
        "http://localhost:3000#",
    ],
)
def test_origin_rejects_malformed_hostname_or_characters(origin):
    with pytest.raises(ValueError):
        Settings.model_validate({**VALID, "APPLICATION_ORIGIN": origin})


@pytest.mark.parametrize("domain", ["exa mple.com", "example.com; secure", "example..com"])
def test_cookie_domain_rejects_malformed_hostname(domain):
    with pytest.raises(ValueError):
        Settings.model_validate({**VALID, "COOKIE_DOMAIN": domain})


@pytest.mark.parametrize(
    "origin",
    ["http://localhost:3000", "https://example.com", "http://127.0.0.1:8000", "http://[::1]:8000"],
)
def test_origin_accepts_localhost_ip_and_domain(origin):
    assert (
        Settings.model_validate({**VALID, "APPLICATION_ORIGIN": origin}).application_origin
        == origin
    )


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("TELEMETRY_NETWORK_TIMEOUT_SECONDS", "nan"),
        ("TELEMETRY_NETWORK_TIMEOUT_SECONDS", "inf"),
        ("TELEMETRY_ITEM_MAX_AGE_SECONDS", "0"),
        ("TELEMETRY_TRACE_QUEUE_CAPACITY", "513"),
        ("TELEMETRY_MAX_ATTRIBUTE_CHARS", "11"),
        ("TELEMETRY_OTLP_ENDPOINT", "http://user:secret-token@collector:4318"),
    ],
)
def test_telemetry_configuration_is_bounded_and_reports_only_field_names(monkeypatch, field, value):
    for name, expected in VALID.items():
        monkeypatch.setenv(name, expected)
    monkeypatch.setenv(field, value)
    with pytest.raises(ConfigurationError) as error:
        load_settings()
    assert field in str(error.value)
    assert value not in str(error.value)
