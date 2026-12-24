"""Preview and reconcile the ten reviewed demo staff through the normal Admin API.

Run with ``python -m app.demo.sync_staff --help``. No database or reset access is used.
"""

import argparse
import hashlib
import json
import os
import sys
from http.cookiejar import CookieJar
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPCookieProcessor, HTTPRedirectHandler, Request, build_opener

from app.demo.data import SeedError, load_dataset, seed_id
from app.demo.routing_demo import load_routing_manifest


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise SeedError("Unexpected API redirect; check the explicit application origin")


class AdminClient:
    def __init__(self, origin: str):
        parsed = urlsplit(origin)
        if (
            parsed.scheme != "https"
            or not parsed.hostname
            or parsed.username
            or parsed.password
            or parsed.path not in {"", "/"}
            or parsed.query
            or parsed.fragment
        ):
            raise SeedError("Origin must be an explicit HTTPS application origin")
        self.origin = origin.rstrip("/")
        self.opener = build_opener(HTTPCookieProcessor(CookieJar()), NoRedirect())
        self.actor: tuple[str, str] | None = None

    def request(self, path, *, method="GET", body=None, headers=None):
        request = Request(
            self.origin + "/api/v1" + path,
            data=json.dumps(body).encode() if body is not None else None,
            method=method,
            headers={"Origin": self.origin, "Content-Type": "application/json", **(headers or {})},
        )
        try:
            with self.opener.open(request, timeout=20) as response:
                raw = response.read(1024 * 1024 + 1)
            if len(raw) > 1024 * 1024:
                raise SeedError("API response exceeds the supported size")
            result = json.loads(raw)
            if not isinstance(result, dict):
                raise SeedError("Admin API response must be a JSON object")
            return result
        except HTTPError as exc:
            # Never print response bodies, cookie values or credential-bearing exceptions.
            raise SeedError(f"Admin API returned HTTP {exc.code}; no automatic retry") from None

    def login(self, email, password):
        actor = self.request(
            "/auth/login", method="POST", body={"email": email, "password": password}
        )
        if actor["role"] != "ADMIN":
            raise SeedError("The configured account must be ADMIN")
        self.actor = (actor["id"], actor["session_generation"])

    def put(self, path, body):
        csrf = self.request("/auth/csrf")
        actor = self.request("/auth/me")
        if (
            self.actor is None
            or self.actor != (csrf["user_id"], csrf["session_generation"])
            or self.actor != (actor["id"], actor["session_generation"])
            or actor["role"] != "ADMIN"
        ):
            raise SeedError("Admin session changed; inspect current state before continuing")
        return self.request(
            path, method="PUT", body=body, headers={"X-CSRF-Token": csrf["csrf_token"]}
        )

    def items(self, path, **query):
        items, revision = [], None
        for page in range(1, 102):
            result = self.request(path + "?" + urlencode({**query, "page": page, "page_size": 100}))
            if "revision" in result:
                if revision is not None and revision != result["revision"]:
                    raise SeedError("Routing changed during pagination; preview again")
                revision = result["revision"]
            items.extend(result["items"])
            if len(items) == result["total"]:
                return items, revision
            if not result["items"] or len(items) > result["total"]:
                break
        raise SeedError("Incomplete catalog pagination")


def fingerprint(value):
    return hashlib.sha256(
        json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()


def active_assignments(profile):
    return {
        "memberships": sorted(m["faculty_id"] for m in profile["memberships"] if m["is_active"]),
        "scopes": sorted(
            (s["faculty_id"], s["major_id"], s["purpose_id"])
            for s in profile["scopes"]
            if s["is_active"]
        ),
    }


def prepare(client):
    manifest = load_routing_manifest()
    staff = [a for a in load_dataset().accounts if a.role == "STAFF"]
    if len(staff) != 10 or {a.email for a in staff} != {s.staff_email for s in manifest.scopes}:
        raise SeedError("The reviewed manifest must cover all ten demo staff")
    faculties, revision = client.items("/admin/routing", kind="faculties")
    majors, major_revision = client.items("/admin/routing", kind="majors")
    if revision != major_revision:
        raise SeedError("Routing changed during inspection; preview again")
    accounts, _ = client.items("/admin/accounts", role="STAFF")
    purposes, _ = client.items("/admin/purposes")
    operations, profiles = [], {}

    def catalog(rows, definitions, kind, parents=None):
        identifiers = {}
        for entry in definitions:
            matching = [r for r in rows if r["code"].casefold() == entry.code.casefold()]
            identifier = str(seed_id("routing_" + kind, entry.code))
            body = {"code": entry.code, "name": entry.name, "is_active": True}
            if parents is not None:
                body["faculty_id"] = parents[entry.faculty_code]
            if matching:
                row = matching[0]
                if len(matching) != 1 or any(row[k] != v for k, v in body.items()):
                    raise SeedError("Existing routing catalog conflicts with the reviewed manifest")
                identifier = row["id"]
            else:
                if any(r["id"] == identifier or r["name"] == entry.name for r in rows):
                    raise SeedError(
                        "Routing catalog name or identifier needs manual reconciliation"
                    )
                operations.append({"path": f"/admin/routing/{kind}/{identifier}", "body": body})
            identifiers[entry.code] = identifier
        return identifiers

    faculty_ids = catalog(faculties, manifest.faculties, "faculties")
    major_ids = catalog(majors, manifest.majors, "majors", faculty_ids)
    purpose_ids = {}
    for code in {s.purpose_code for s in manifest.scopes}:
        matching = [p for p in purposes if p["code"] == code and p["is_active"]]
        if len(matching) != 1:
            raise SeedError("A required demo purpose is missing or inactive")
        purpose_ids[code] = matching[0]["id"]
    placeholder_ids = {f["id"] for f in faculties if f["name"] == "Khoa demo staging"}
    summary = []
    for account in staff:
        matching = [a for a in accounts if a["email"] == account.email]
        if len(matching) != 1:
            raise SeedError("A reviewed demo staff account is missing or duplicated")
        user = matching[0]
        if (
            user["name"] != account.name
            or user["role"] != "STAFF"
            or not user["is_active"]
            or user["deleted_at"] is not None
        ):
            raise SeedError(
                "A demo staff identity is inactive, deleted or differs from the manifest"
            )
        path = f"/admin/routing/staff/{user['id']}"
        profile = client.request(path)
        if profile["revision"] != revision:
            raise SeedError("Routing changed during profile inspection; preview again")
        profiles[user["id"]] = profile
        current = active_assignments(profile)
        members = set(current["memberships"]) - placeholder_ids
        scopes = {tuple(s) for s in current["scopes"] if s[0] not in placeholder_ids}
        wanted = [s for s in manifest.scopes if s.staff_email == account.email]
        for scope in wanted:
            faculty_id = faculty_ids[scope.faculty_code]
            members.add(faculty_id)
            scopes.add((faculty_id, major_ids[scope.major_code], purpose_ids[scope.purpose_code]))
        desired = {"memberships": sorted(members), "scopes": sorted(scopes)}
        if desired != current:
            operations.append(
                {
                    "path": path,
                    "body": {
                        "memberships": [
                            {"faculty_id": f, "is_active": True} for f in sorted(members)
                        ],
                        "scopes": [
                            {"faculty_id": f, "major_id": m, "purpose_id": p, "is_active": True}
                            for f, m, p in sorted(scopes)
                        ],
                    },
                }
            )
        summary.append(
            {"name": account.name, "email": account.email, "reviewed_scopes": len(wanted)}
        )
    final = client.request("/admin/routing?kind=faculties&page_size=1")
    if final["revision"] != revision:
        raise SeedError("Routing changed during planning; preview again")
    plan = {
        "origin": client.origin,
        "manifest_sha256": manifest.sha256,
        "revision": revision,
        "before": {"faculties": faculties, "majors": majors, "staff": profiles},
        "staff": summary,
        "operations": operations,
    }
    return {**plan, "plan_sha256": fingerprint(plan)}


def reconcile(client, plan, reviewed=None):
    if reviewed is None:
        return {"applied": False, "plan": plan}
    if reviewed.get("plan_sha256") != plan["plan_sha256"]:
        raise SeedError("Preview differs from current staging state; review a fresh preview")
    revision = plan["revision"]
    completed = 0
    for operation in plan["operations"]:
        result = client.put(operation["path"], {**operation["body"], "expected_revision": revision})
        revision = result["revision"]
        completed += 1
        print(f"Applied {completed}/{len(plan['operations'])} routing operations", file=sys.stderr)
    verified = prepare(client)
    if verified["operations"]:
        raise SeedError(
            "Read-back differs from the reviewed assignments; inspect the staging state"
        )
    return {"applied": True, "completed": completed, "before": plan, "verified": verified}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origin", required=True, help="Explicit HTTPS application origin")
    parser.add_argument("--report", required=True, type=Path, help="New JSON report file")
    parser.add_argument(
        "--apply-plan", type=Path, help="Apply the unchanged plan from a preview report"
    )
    args = parser.parse_args()
    try:
        # Reserve the report before any changes. Never overwrite the preview or prior evidence.
        with args.report.open("x", encoding="utf-8") as report:
            reviewed = None
            if args.apply_plan:
                reviewed = json.loads(args.apply_plan.read_text(encoding="utf-8"))["plan"]
            client = AdminClient(args.origin)
            email = os.environ.get("DEMO_SYNC_ADMIN_EMAIL")
            password = os.environ.get("DEMO_SYNC_ADMIN_PASSWORD")
            if not email or not password:
                raise SeedError("Set DEMO_SYNC_ADMIN_EMAIL and DEMO_SYNC_ADMIN_PASSWORD privately")
            client.login(email, password)
            plan = prepare(client)
            # Persist the complete pre-change snapshot before sending the first PUT.
            json.dump({"status": "prepared", "plan": plan}, report, ensure_ascii=False, indent=2)
            report.flush()
            os.fsync(report.fileno())
            result = reconcile(client, plan, reviewed)
            report.seek(0)
            json.dump(result, report, ensure_ascii=False, indent=2)
            report.truncate()
        outcome = "Verified" if args.apply_plan else "Prepared assignments for"
        print(f"{outcome} ten demo staff; report saved to {args.report}")
        return 0
    except Exception as exc:
        message = (
            str(exc) if isinstance(exc, SeedError) else "Connection, configuration or report failed"
        )
        print(
            f"Staff routing sync stopped: {message}. Inspect current state before retrying.",
            file=sys.stderr,
        )
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
