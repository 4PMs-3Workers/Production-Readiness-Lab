"""Serialized deployment decisions; stable promotion follows complete live verification."""

from __future__ import annotations

import time
from collections.abc import Callable
from contextlib import nullcontext
from dataclasses import dataclass
from typing import Literal
from uuid import uuid4

from tools.deploy.release_images import Registry
from tools.deploy.release_manifest import (
    ACCOUNT_LIFECYCLE_TRANSITION,
    PREDECESSOR_SCHEMA,
    ROUTING_PREDECESSOR_SCHEMA,
    SCHEMA,
    SUPPORT_SCHEMA,
    Configuration,
    canonical,
    configuration,
    parse,
    previous_configuration,
)
from tools.deploy.rollout_lock import operation_lock
from tools.deploy.rollout_preflight import Prepared, ReleaseConsumer
from tools.deploy.rollout_readiness import ready
from tools.deploy.rollout_runtime import (
    DatabaseIdentity,
    Deadline,
    PredecessorPolicy,
    ReleaseRuntime,
)
from tools.deploy.rollout_schema import require_schema
from tools.deploy.rollout_state import (
    TERMINAL,
    Event,
    HostState,
    Operation,
    Phase,
    Reason,
    Refusal,
    RolloutError,
    Selection,
    Verification,
    timestamp,
)
from tools.deploy.rollout_store import StateStore, replace_state


@dataclass(frozen=True)
class ConfigurationTransition:
    previous_host_sha256: str
    previous_release: Configuration


@dataclass(frozen=True)
class RollbackPlan:
    prepared: Prepared
    database: DatabaseIdentity
    policy: PredecessorPolicy | None
    source: Prepared | None = None


class RolloutController:
    def __init__(
        self,
        store: StateStore,
        registry: Registry,
        runtime: ReleaseRuntime,
        orchestrator_sha: str,
        configuration_sha256: str,
        *,
        smoke: Callable[[ReleaseRuntime], list[str]],
        readiness: Callable[[ReleaseRuntime], None] = ready,
        transition: ConfigurationTransition | None = None,
        transition_resolver: Callable[[HostState], ConfigurationTransition | None] | None = None,
    ):
        self.store, self.registry, self.runtime = store, registry, runtime
        self.source_sha, self.configuration_sha256 = orchestrator_sha, configuration_sha256
        self.consumer = ReleaseConsumer(registry, store, root=runtime.root)
        self.smoke, self.readiness = smoke, readiness
        self.transition = transition
        self.transition_resolver = transition_resolver
        self.state: HostState | None = None
        self.started = 0.0
        self.started_at = ""

    def _budget(self, seconds: float) -> None:
        budget = Deadline(seconds)
        self.runtime.deadline = budget
        self.registry.deadline = budget.expires

    def _host(self, *, allow_transition: bool = False) -> HostState:
        state = self.store.load() or HostState(
            project=self.runtime.project, configuration_sha256=self.configuration_sha256
        )
        if state.project != self.runtime.project:
            raise RolloutError("incompatible-configuration")
        if self.transition_resolver is not None:
            self.transition = self.transition_resolver(state)
        if state.configuration_sha256 != self.configuration_sha256:
            transition = self.transition
            if (
                not allow_transition
                or transition is None
                or state.configuration_sha256 != transition.previous_host_sha256
                or state.stable is None
                or state.stable.configuration_sha256 != transition.previous_release.sha256
                or self.store.manifest(state.stable).configuration != transition.previous_release
            ):
                raise RolloutError("incompatible-configuration")
            if state.operation is not None and (
                state.operation.phase not in TERMINAL or state.operation.requires_recovery
            ):
                raise RolloutError("interrupted-operation")
        return state

    def _interrupted(self, state: HostState) -> HostState:
        op = state.operation
        if op is None or op.phase in TERMINAL:
            return state
        data = op.model_dump(mode="json")
        # Across a crash/reboot monotonic clocks cannot be joined. Retain the
        # last measured elapsed lower bound and explicitly mark it interrupted.
        data["events"].append(
            Event(
                phase="interrupted",
                at=timestamp(),
                elapsed_seconds=op.events[-1].elapsed_seconds,
                reason="interrupted-operation",
            ).model_dump(mode="json")
        )
        state = replace_state(
            state, operation=parse(canonical(data), Operation).model_dump(mode="json")
        )
        self.store.save(state)
        return state

    @staticmethod
    def _needs_recovery(state: HostState) -> bool:
        return state.operation is not None and state.operation.requires_recovery

    def _begin(
        self,
        state: HostState,
        selected: Selection,
        command: Literal["deploy", "rollback"] = "deploy",
        *,
        rebind: bool = False,
        migration_source: Selection | None = None,
    ) -> None:
        op = Operation(
            operation_id=uuid4().hex,
            command=command,
            orchestrator_sha=self.source_sha,
            target=selected,
            recovery_pending=command == "rollback" or self._needs_recovery(state),
            migration_source=migration_source,
            migration_started=(command == "deploy" and self._needs_recovery(state))
            and state.operation is not None
            and (
                state.operation.migration_started
                or any(event.phase == "migration" for event in state.operation.events)
            ),
            events=[
                Event(
                    phase="preflight" if command == "deploy" else "rollback_preflight",
                    at=self.started_at,
                    elapsed_seconds=0.0,
                )
            ],
        )
        self.state = replace_state(
            state,
            configuration_sha256=self.configuration_sha256,
            operation=op.model_dump(mode="json"),
            refusal=None,
        )
        if rebind:
            self.store.save(self.state, previous_configuration_sha256=state.configuration_sha256)
        else:
            self.store.save(self.state)

    def _transition(
        self,
        phase: Phase,
        *,
        reason: Reason | None = None,
        verification: Verification | None = None,
        operation_changes: dict | None = None,
        **changes,
    ) -> HostState:
        assert self.state is not None and self.state.operation is not None
        data = self.state.operation.model_dump(mode="json")
        data.update(operation_changes or {})
        if phase == "migration":
            data["migration_started"] = True
        if phase in {"succeeded", "rolled_back"}:
            data["recovery_pending"] = False
        data["events"].append(
            Event(
                phase=phase,
                at=timestamp(),
                elapsed_seconds=time.monotonic() - self.started,
                reason=reason,
            ).model_dump(mode="json")
        )
        data["verification"] = verification.model_dump(mode="json") if verification else None
        operation = parse(canonical(data), Operation)
        state = replace_state(self.state, operation=operation.model_dump(mode="json"), **changes)
        self.store.save(state)
        self.state = state
        return state

    def _proof(self, checks: list[str], schema_revision: str = SCHEMA) -> Verification:
        return Verification(
            schema_revision=schema_revision,
            image_identity_verified=True,
            database_volume_preserved=True,
            worker_progress_verified=True,
            smoke_checks=checks,
        )

    def _failed(self, error: Exception) -> HostState:
        committed = self._committed_terminal()
        if committed is not None:
            return committed
        reason: Reason = error.reason if isinstance(error, RolloutError) else "unexpected-failure"
        return self._transition("failed", reason=reason)

    def _committed_terminal(self) -> HostState | None:
        disk = self.store.load()
        if (
            disk is not None
            and disk.operation is not None
            and self.state is not None
            and self.state.operation is not None
            and disk.operation.operation_id == self.state.operation.operation_id
            and disk.operation.phase in {"succeeded", "rolled_back"}
        ):
            # A replace may succeed before a directory fsync reports an error.
            # Never overwrite that verified stable pointer with an older in-memory copy.
            return self._refuse(disk, disk.operation.command, "invalid-state")
        return None

    def _refuse(
        self, state: HostState, command: Literal["deploy", "rollback"], reason: Reason
    ) -> HostState:
        refusal = Refusal(command=command, at=self.started_at, reason=reason)
        self.state = replace_state(state, refusal=refusal.model_dump(mode="json"))
        self.store.save(self.state)
        return self.state

    def _migration_revisions(self, state: HostState) -> list[str]:
        if state.stable is not None and self.transition is not None:
            manifest = self.store.manifest(state.stable)
            if (
                manifest.configuration == self.transition.previous_release
                and manifest.accepted_schema_revisions
                in (
                    [PREDECESSOR_SCHEMA],
                    [ROUTING_PREDECESSOR_SCHEMA],
                    ["20261211_1200_faculty_routing"],
                    [SUPPORT_SCHEMA],
                )
            ):
                return [SCHEMA, *manifest.accepted_schema_revisions]
        return [SCHEMA]

    def _preflight(
        self,
        prepared: Prepared,
        *,
        allow_empty: bool,
        schema_revisions: list[str] | None = None,
        state: HostState | None = None,
        resume: bool = False,
    ) -> None:
        self.consumer.verify(prepared)
        self.runtime.select(prepared.manifest)
        self.runtime.validate_plan()
        self.runtime.vendor_images()
        # Calculate resume schema only after verification and overlay selection.
        if state is not None:
            schema_revisions = self._migration_input_schema_revisions(
                state, prepared, resume=resume
            )
        require_schema(
            self.runtime.schema(),
            schema_revisions or prepared.manifest.accepted_schema_revisions,
            allow_empty=allow_empty,
        )

    def _migration_input_schema_revisions(
        self, state: HostState, prepared: Prepared, *, resume: bool = False
    ) -> list[str]:
        operation = state.operation
        if (
            resume
            and operation is not None
            and operation.command == "deploy"
            and operation.requires_recovery
            and operation.target == prepared.selected
            and (
                operation.migration_started
                or any(event.phase == "migration" for event in operation.events)
            )
        ):
            observed = self.runtime.schema()
            candidate_revisions = prepared.manifest.accepted_schema_revisions
            if observed.revisions == candidate_revisions:
                # A stamped candidate schema is resumable only with its complete
                # expected catalog; reject a partial migration before rerunning it.
                require_schema(observed, candidate_revisions)
                return candidate_revisions
        if state.stable is not None and prepared.manifest.previous_stable == state.stable.reference:
            return self.store.manifest(state.stable).accepted_schema_revisions
        return prepared.manifest.accepted_schema_revisions

    @staticmethod
    def _expected_stable(state: HostState, expected: str | None) -> HostState:
        # CD preconditions are checked under the lifecycle lock, before recording
        # an interruption/refusal or replacing the pending operation.
        if expected is not None and (state.stable is None or state.stable.reference != expected):
            raise RolloutError("incompatible-configuration")
        return state

    def deploy(
        self, reference: str, *, resume: bool = False, expected_stable: str | None = None
    ) -> HostState:
        with operation_lock(self.store):
            self._budget(600)
            self.started, self.started_at = time.monotonic(), timestamp()
            state = self._interrupted(
                self._expected_stable(self._host(allow_transition=True), expected_stable)
            )
            rebind = state.configuration_sha256 != self.configuration_sha256
            if self._needs_recovery(state):
                op = state.operation
                assert op is not None
                if (
                    not resume
                    or op.command != "deploy"
                    or reference != op.target.reference
                    or any(
                        e.phase in {"rollback_rollout", "rollback_readiness", "rollback_smoke"}
                        for e in op.events
                    )
                ):
                    return self._refuse(state, "deploy", "interrupted-operation")
            try:
                revisions = self._migration_revisions(state)
                prepared = self.consumer.resolve(reference)
                if (
                    self._needs_recovery(state)
                    and state.operation is not None
                    and prepared.selected != state.operation.target
                ):
                    raise RolloutError("invalid-manifest")
                if rebind:
                    assert state.stable is not None
                    if prepared.manifest.previous_stable != state.stable.reference:
                        raise RolloutError("invalid-manifest")
                    self._preflight(
                        prepared,
                        allow_empty=False,
                        state=state,
                        resume=resume,
                    )
            except RolloutError as error:
                return self._refuse(state, "deploy", error.reason)
            self._begin(state, prepared.selected, rebind=rebind)
            try:
                stable_retry = resume and state.stable == prepared.selected
                if state.stable is None:
                    if not prepared.manifest.bootstrap:
                        raise RolloutError("invalid-manifest")
                elif not stable_retry and (
                    prepared.manifest.bootstrap
                    or prepared.manifest.previous_stable != state.stable.reference
                ):
                    raise RolloutError("invalid-manifest")
                if not rebind:
                    self._preflight(
                        prepared,
                        allow_empty=state.stable is None,
                        state=state,
                        resume=resume,
                    )
                self._transition("migration")
                before = self.runtime.prepare_database()
                require_schema(
                    self.runtime.schema(),
                    self._migration_input_schema_revisions(state, prepared, resume=resume),
                    allow_empty=state.stable is None,
                )
                self.runtime.migrate()
                self.runtime.apply_grants()
                require_schema(self.runtime.schema(), prepared.manifest.accepted_schema_revisions)
                self.runtime.require_database(before)
                self._transition("rollout")
                self.runtime.rollout()
                self.runtime.require_database(before)
                self._transition("readiness")
                self.readiness(self.runtime)
                self.runtime.verify_images()
                self._transition("smoke")
                checks = self.smoke(self.runtime)
                require_schema(self.runtime.schema(), prepared.manifest.accepted_schema_revisions)
                self.runtime.verify_images()
                self.runtime.require_database(before)
                self.runtime.deadline.remaining()
                return self._transition(
                    "succeeded",
                    verification=self._proof(
                        checks, prepared.manifest.accepted_schema_revisions[0]
                    ),
                    stable=prepared.selected.model_dump(mode="json"),
                    previous_stable=(
                        state.previous_stable.model_dump(mode="json")
                        if stable_retry and state.previous_stable
                        else (
                            state.stable.model_dump(mode="json")
                            if state.stable and not stable_retry
                            else None
                        )
                    ),
                )
            except Exception as error:
                committed = self._committed_terminal()
                if committed is not None:
                    return committed
                assert self.state is not None and self.state.operation is not None
                phase = self.state.operation.phase
                if (
                    phase == "smoke"
                    and isinstance(error, RolloutError)
                    and error.reason == "routing-preparation-required"
                ):
                    # Retain the candidate and original stable pointer while an
                    # ADMIN prepares reviewed routing through the normal API.
                    # --resume must still perform the complete business smoke.
                    return self._failed(error)
                if state.stable is not None and (
                    phase in {"rollout", "readiness", "smoke"}
                    or phase == "migration"
                    and len(revisions) == 2
                ):
                    return self._automatic_restore(state.stable, prepared.selected, error)
                return self._failed(error)

    def _automatic_restore(
        self, target: Selection, migration_source: Selection, error: Exception
    ) -> HostState:
        reason: Reason = error.reason if isinstance(error, RolloutError) else "unexpected-failure"
        # This is the measured decision. The existing operation/lock stays owned,
        # while every registry, Compose and HTTP call now shares this 300s budget.
        self._budget(300)
        self._transition(
            "rollback_preflight",
            operation_changes={
                "fallback": target.model_dump(mode="json"),
                "trigger_reason": reason,
            },
        )
        try:
            return self._restore(target, migration_source=migration_source)
        except Exception as rollback_error:
            return self._failed(rollback_error)

    def _rollback_preflight(
        self, target: Selection, migration_source: Selection | None = None
    ) -> RollbackPlan:
        prepared = self.consumer.prepare(target.reference, expected=target)
        self.runtime.select(prepared.manifest)
        self.runtime.validate_plan()
        self.runtime.vendor_images()
        revisions = prepared.manifest.accepted_schema_revisions
        schema = self.runtime.schema()
        needs_downgrade = revisions in (
            [PREDECESSOR_SCHEMA],
            [ROUTING_PREDECESSOR_SCHEMA],
        ) and schema.revisions == [SCHEMA]
        require_schema(schema, [SCHEMA] if needs_downgrade else revisions)
        source = None
        if needs_downgrade:
            if migration_source is None:
                raise RolloutError("rollback-unavailable")
            source = self.consumer.prepare(migration_source.reference, expected=migration_source)
            if source.manifest.accepted_schema_revisions != [SCHEMA]:
                raise RolloutError("rollback-incompatible")
            self.runtime.select(source.manifest)
            self.runtime.validate_plan()
            self.runtime.select(prepared.manifest)
        database = self.runtime.database_identity()
        current = configuration(self.runtime.overlay, self.runtime.observability, self.runtime.root)
        # prepare() accepts only the exact current configuration or the reviewed predecessor.
        predecessor = prepared.manifest.configuration == previous_configuration(
            current, transition=ACCOUNT_LIFECYCLE_TRANSITION
        )
        policy = (
            self.runtime.prepare_predecessor_policy()
            if predecessor or source is not None and revisions == [PREDECESSOR_SCHEMA]
            else None
        )
        if needs_downgrade:
            self._require_reversible(revisions)
        return RollbackPlan(prepared, database, policy, source)

    def _require_reversible(self, revisions: list[str]) -> None:
        if revisions == [ROUTING_PREDECESSOR_SCHEMA]:
            self.runtime.require_reversible_routing()
        else:
            self.runtime.require_reversible_soft_delete()

    def _restore(
        self,
        target: Selection,
        plan: RollbackPlan | None = None,
        migration_source: Selection | None = None,
    ) -> HostState:
        if plan is None:
            plan = self._rollback_preflight(target, migration_source)
        prepared, before = plan.prepared, plan.database
        source = plan.source
        revisions = prepared.manifest.accepted_schema_revisions
        with (
            self.runtime.predecessor_policy_guard(plan.policy)
            if plan.policy is not None
            else nullcontext()
        ):
            if source is not None:
                self._require_reversible(revisions)
            self._transition("rollback_rollout")
        if source is not None:
            self.runtime.select(source.manifest)
            if revisions == [ROUTING_PREDECESSOR_SCHEMA]:
                self.runtime.downgrade_routing()
            else:
                self.runtime.downgrade_soft_delete()
            self.runtime.require_database(before)
            self.runtime.select(prepared.manifest)
            require_schema(self.runtime.schema(), revisions)
        self.runtime.rollout()
        self.runtime.require_database(before)
        self._transition("rollback_readiness")
        self.readiness(self.runtime)
        self.runtime.verify_images()
        self._transition("rollback_smoke")
        checks = self.smoke(self.runtime)
        require_schema(self.runtime.schema(), prepared.manifest.accepted_schema_revisions)
        self.runtime.verify_images()
        self.runtime.require_database(before)
        self.runtime.deadline.remaining()
        assert self.state is not None and self.state.operation is not None
        previous = self.state.previous_stable if self.state.operation.command == "deploy" else None
        return self._transition(
            "rolled_back",
            verification=self._proof(checks, prepared.manifest.accepted_schema_revisions[0]),
            stable=target.model_dump(mode="json"),
            previous_stable=previous.model_dump(mode="json") if previous else None,
        )

    def rollback(self, *, expected_stable: str | None = None) -> HostState:
        with operation_lock(self.store):
            self._budget(300)
            self.started, self.started_at = time.monotonic(), timestamp()
            state = self._interrupted(self._expected_stable(self._host(), expected_stable))
            target = state.previous_stable
            source = state.stable
            if self._needs_recovery(state):
                assert state.operation is not None
                if state.operation.command == "rollback":
                    target = state.operation.target
                    source = state.operation.migration_source
                else:
                    target = state.stable
                    source = state.operation.target
            if target is None:
                return self._refuse(state, "rollback", "rollback-unavailable")
            try:
                plan = self._rollback_preflight(target, source if source != target else None)
            except RolloutError as error:
                # A read-only refusal must preserve the operation and recovery
                # target that were already pending on disk.
                return self._refuse(state, "rollback", error.reason)
            self._begin(
                state, target, "rollback", migration_source=source if source != target else None
            )
            try:
                return self._restore(target, plan)
            except Exception as error:
                assert self.state is not None and self.state.operation is not None
                if (
                    not self._needs_recovery(state)
                    and self.state.operation.phase == "rollback_preflight"
                    and isinstance(error, RolloutError)
                    and error.reason == "rollback-incompatible"
                ):
                    return self._refuse(state, "rollback", error.reason)
                return self._failed(error)
