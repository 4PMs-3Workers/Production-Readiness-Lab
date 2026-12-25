# Optional BIZ-03 routing lab

The `routing-v1` component extends DEMO-02 with reviewed fictional routing data.
It is separate from `dataset.json` and `scenarios.json`: neither core manifest is
rewritten, and the default provision/seed/reset commands still work without it.
The current runtime enforces BIZ-03 on new consultations in either mode. A core
lab can use the Admin routing screen to configure a positive booking case; its
historical read/cancel/outcome flows do not require a routing backfill.

## Fresh opt-in provisioning

Follow [the core reset prerequisites](demo-reset.md), including a private password
source, an explicitly disposable local target and ownership file outside the repo.
Add the flag only when creating a new target:

```powershell
python tools/scripts/provision_demo_target.py --database prl_demo_scenarios_<uuid-hex> --ownership-file <private-owner-file> --with-routing
```

The command validates the known Alembic head, creates a fresh UUID database,
initializes the unchanged core and then the separately registered routing component.
The private owner proof binds **both** component versions and manifest hashes.
There is no enrollment, overwrite or upgrade flag for an existing/core-only proof.
An interrupted provision retains an incomplete proof and refuses reset; inspect
only that owned target before starting a fresh provision.

The packaged [routing manifest](../../src/backend/app/demo/routing.json) contains
seven faculties, eighteen majors, thirty explicit student mappings and thirty-three
staff specialty/purpose scopes. IDs derive deterministically from stable codes or
the complete scope tuple. Memberships derive from those explicit scopes. No live
free-text matching selects a catalog ID. Legacy faculty/major fields remain intact;
existing account email, credentials, booking quota and consultation history are
not replaced by the component initializer.

The initializer is insert-only. Its durable receipt makes an unchanged replay a
verification operation; mismatched configuration or receipt fails before inserting
or overwriting rows. An edited lab is handled through the Admin screen and reviewed
reset preview rather than an automatic reseed.

## Existing staging staff

The packaged Admin API client also runs against an existing HTTPS demo deployment.
Use it after the base seed when the ten staff exist but normalized routing is absent
or still uses `Khoa demo staging`. It reads the same `routing.json` as fresh provisioning.
The backend image includes the module through its existing `app` package copy.

Provide `DEMO_SYNC_ADMIN_EMAIL` and `DEMO_SYNC_ADMIN_PASSWORD` through the private
operator environment. They must identify an existing Admin on the explicit origin.
No credentials belong in a report, command argument or committed environment file.

```powershell
python -m app.demo.sync_staff --origin https://husbridge.id.vn --report staff-routing-preview.json
```

Inspect the JSON preview. It contains the current routing revision, the complete
faculty/major and ten staff snapshots, and the proposed ordered API operations.
The reviewed fixture supplies 7 faculties, 18 majors, 11 staff faculty memberships
and 33 faculty/major/purpose scopes across all 10 staff. Existing matching catalog
codes retain their IDs. Missing catalogs are created before assigning staff.

```powershell
python -m app.demo.sync_staff --origin https://husbridge.id.vn --apply-plan staff-routing-preview.json --report staff-routing-applied.json
```

Apply re-reads current state and requires the same preview fingerprint. Each write
uses the current routing revision, an authenticated Admin session and its CSRF token.
Catalog conflicts, inactive catalog entries and changed demo identities stop the
command before applying a plan. Custom active staff assignments are retained.
Memberships and scopes under the exact temporary faculty name `Khoa demo staging`
are omitted from the staff replacement, which deactivates them through the Admin API
while retaining their database history. The temporary catalog itself is retained.

The sync does not modify student profiles, credentials, appointments or staff
acceptance preferences. The server can leave a newly introduced staff-purpose pair
not accepting. Inspect acceptance flags and student faculty/major mappings before
using a staff member for a new booking.

API operations commit individually. A connection failure or version conflict can
leave an applied prefix. The new report contains the pre-change plan before the
first write, and stderr records the last confirmed operation. Inspect current state
and generate a fresh preview before continuing. There are no automatic mutation
retries. After all writes, the command reads all ten staff again and requires that
planning produces no remaining operations. Re-running an unchanged completed sync
does not issue additional PUTs.

This command does not register a fresh disposable target or a `routing-v1` reset
receipt. The existing provisioning and reset ownership contracts still apply.

## Routing walkthrough

Use the passwords from the private lab configuration, never from a committed file.

1. Log in as an ADMIN. Open **Khoa và phân công tư vấn**. Inspect faculties/majors,
   then select a student or staff account. Verify stable code/faculty fields and
   explicit scope rows. `nam.dang` demonstrates membership in multiple faculties.
2. Choose a student with major `CS` from the manifest. For **THESIS_RESEARCH**,
   `lan.vo` is eligible; `nam.dang` has thesis scope in PHYS and is excluded for CS.
   For **CAREER_INTERNSHIP**, `ha.le` is eligible; `huy.pham` has CHEM scope and is
   excluded. Career guidance has no implicit school-wide exception.
3. Choose a `DS` student. The same SCI faculty alone does not make `lan.vo` eligible
   for thesis or `ha.le` eligible for career. Other-purpose preferences do not grant
   these specialties. GENERAL_ADVICE and OTHER also require explicit matching scope.
4. Book through an eligible staff choice and available slot. Read the saved booking;
   ask the staff member to create a proposal, then accept it as the owning student.
   Both operations revalidate current routing. Original booking evidence stays intact.
5. As ADMIN, revoke that scope while a proposal is pending. The original appointment
   and pending proposal remain; acceptance/new proposal creation is rejected clearly.
   Restore the reviewed scope to proceed, or use the existing cancellation/decline
   flow. There is no automatic cancellation or reassignment.
6. Clear the student's normalized profile as ADMIN. Listing/slots/new bookings show
   the explicit incomplete-profile error. STAFF/STUDENT cannot repair or broaden
   assignments themselves. ADMIN can assign the verified pair and reload choices.

Student choices expose staff name, faculty and relevant specialty. The staff profile
shows managed memberships/scopes read-only and reuses its existing private login
email. Switching accounts or losing a session clears private views/drafts.

## Reset and ownership boundaries

Use the same offline preview → exact confirmation → apply procedure from
[demo-reset.md](demo-reset.md). Preview inventories **all** normalized tables and
the revision, includes them in the state commitment and reports preservation counts.
Unknown accounts, purposes, references, component versions or receipts are refused.

Reset restores core business scenarios and credentials while preserving the current
normalized catalogs, student profiles, memberships, scopes and routing revision.
It retains the registered routing receipt. Staff-purpose parent rows referenced by
preserved scopes cannot be deleted: core pairs are restored to their authored
acceptance values; retained non-core pairs default to not accepting. Other core
staff-purpose rows follow the original rebuild behavior. All of this is in the same
reset transaction; the original scope/profile values are not silently reset.

A routing edit after preview invalidates the plan. Review a fresh preview; do not
edit an owner proof or plan to bypass validation. An uncertain committed reset is
reconciled using its original durable receipt, preserving later lab activity.

The focused MySQL acceptance is `test_routing_demo.py`; core reset/seed tests remain
separate. The normal API E2E and load harnesses own their own schemas and explicitly
seed valid normalized profiles/scopes rather than disabling runtime routing checks.
