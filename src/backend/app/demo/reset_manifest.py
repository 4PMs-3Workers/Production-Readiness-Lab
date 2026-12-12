"""Reviewed component seam; JSON never selects code or grants table ownership."""

import hashlib
from dataclasses import dataclass

from app.demo.data import Dataset, SeedError, load_dataset
from app.demo.intake_demo import COMPONENT
from app.demo.reset_contract import Component, OwnerProof, canonical
from app.demo.routing_demo import RoutingManifest, load_routing_manifest
from app.demo.scenario_data import ScenarioManifest, load_scenario_manifest
from app.demo.scenario_rows import ScenarioBundle, build_bundle
from app.demo.scenario_schedule import ScenarioContext, build_schedule


@dataclass(frozen=True)
class CoreManifest:
    base: Dataset
    scenarios: ScenarioManifest
    routing: RoutingManifest | None = None
    intake: bool = False

    @property
    def base_sha256(self) -> str:
        return hashlib.sha256(canonical(self.base.model_dump(mode="json"))).hexdigest()

    @property
    def components(self) -> tuple[Component, ...]:
        core = (
            Component(
                name="core", version=self.scenarios.version, manifest_sha256=self.scenarios.sha256
            ),
        )
        return (
            core
            + ((self.routing.component,) if self.routing else ())
            + ((COMPONENT,) if self.intake else ())
        )

    def require_owner(self, proof: OwnerProof) -> None:
        if proof.base_sha256 != self.base_sha256 or proof.components != self.components:
            raise SeedError("Demo ownership: unreviewed base manifest or scenario component")

    def bundle(self, context: ScenarioContext) -> ScenarioBundle:
        return build_bundle(self.scenarios, context, build_schedule(self.scenarios, context))


def reviewed_manifest(*, routing: bool = False, intake: bool = False) -> CoreManifest:
    return CoreManifest(
        load_dataset(),
        load_scenario_manifest(),
        load_routing_manifest() if routing or intake else None,
        intake,
    )


def manifest_for_owner(proof: OwnerProof) -> CoreManifest:
    # Only compiled, reviewed component sets exist; unknown JSON cannot
    # select code, upgrade an old proof, or grant ownership of another component.
    manifest = reviewed_manifest(
        routing=any(c.name == "routing" for c in proof.components),
        intake=any(c.name == "intake" for c in proof.components),
    )
    manifest.require_owner(proof)
    return manifest
