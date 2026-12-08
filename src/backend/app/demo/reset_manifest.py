"""Reviewed component seam; JSON never selects code or grants table ownership."""

import hashlib
from dataclasses import dataclass

from app.demo.data import Dataset, SeedError, load_dataset
from app.demo.reset_contract import Component, OwnerProof, canonical
from app.demo.scenario_data import ScenarioManifest, load_scenario_manifest
from app.demo.scenario_rows import ScenarioBundle, build_bundle
from app.demo.scenario_schedule import ScenarioContext, build_schedule


@dataclass(frozen=True)
class CoreManifest:
    base: Dataset
    scenarios: ScenarioManifest

    @property
    def base_sha256(self) -> str:
        return hashlib.sha256(canonical(self.base.model_dump(mode="json"))).hexdigest()

    @property
    def components(self) -> tuple[Component, ...]:
        return (
            Component(
                name="core", version=self.scenarios.version, manifest_sha256=self.scenarios.sha256
            ),
        )

    def require_owner(self, proof: OwnerProof) -> None:
        if proof.base_sha256 != self.base_sha256 or proof.components != self.components:
            raise SeedError("Demo ownership: unreviewed base manifest or scenario component")

    def bundle(self, context: ScenarioContext) -> ScenarioBundle:
        return build_bundle(self.scenarios, context, build_schedule(self.scenarios, context))


def reviewed_manifest() -> CoreManifest:
    # Later BIZ components need reviewed code, schema/ownership validators and
    # explicit registration here. Unknown versions must never be ignored/purged.
    return CoreManifest(load_dataset(), load_scenario_manifest())
