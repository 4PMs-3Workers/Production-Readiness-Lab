import pytest

from app.demo.data import SeedError, load_dataset
from app.demo.scenario_data import ScenarioManifest, load_scenario_manifest


def test_core_manifest_covers_current_states_and_reserved_personas():
    manifest = load_scenario_manifest()
    assert len(manifest.appointments) == 28
    assert {item.status for item in manifest.appointments} == {
        "UPCOMING",
        "CHANGE_PENDING",
        "COMPLETED",
        "CANCELLED",
        "NO_SHOW",
    }
    assert {status for item in manifest.appointments for status in item.proposals} == {
        "PENDING",
        "ACCEPTED",
        "DECLINED",
        "EXPIRED",
        "SUPERSEDED",
        "CANCELLED",
    }
    assert manifest.sha256 == load_scenario_manifest().sha256


@pytest.mark.parametrize(
    "defect", ["duplicate", "new-student", "quota", "pending", "expiry", "decline", "sequence"]
)
def test_inconsistent_authored_manifest_is_rejected(defect):
    data = load_scenario_manifest().model_dump(mode="json")
    if defect == "duplicate":
        data["appointments"][1]["key"] = data["appointments"][0]["key"]
    elif defect == "new-student":
        data["appointments"][0]["student"] = data["personas"]["new"]
    elif defect == "quota":
        data["quota"]["student"] = data["personas"]["new"]
    elif defect == "pending":
        data["appointments"][0]["proposals"] = ["PENDING"]
    elif defect == "decline":
        data["appointments"][0]["proposals"] = ["DECLINED"]
    elif defect == "sequence":
        data["appointments"][0]["proposals"] = ["ACCEPTED", "ACCEPTED"]
    else:
        data["appointments"][0]["proposals"] = ["EXPIRED"]
    with pytest.raises(SeedError):
        ScenarioManifest.model_validate(data).review(load_dataset())
