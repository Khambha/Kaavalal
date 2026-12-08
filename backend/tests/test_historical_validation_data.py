import csv
from pathlib import Path


BACKEND_DIR = Path(__file__).resolve().parents[1]


def read_csv(relative_path):
    with (BACKEND_DIR / relative_path).open(encoding="utf-8-sig", newline="") as source:
        return list(csv.DictReader(source))


def test_flood_training_rows_are_marked_as_proxy_not_observed_events():
    rows = read_csv("app/ml_model/flood/flood_training.csv")

    assert len(rows) == 1260
    assert {row["target_status"] for row in rows} == {"PROXY_ONLY_NOT_OBSERVED"}
    assert {row["prediction_horizon_hours"] for row in rows} == {"24"}
    assert all(0 <= float(row["flood_risk_score_next_24h_proxy_0_100"]) <= 100 for row in rows)


def test_landslide_training_rows_are_screening_proxies_not_occurrence_labels():
    rows = read_csv("app/ml_model/landslide/landslide_training_with_score.csv")

    assert len(rows) == 1120
    assert {row["target_status"] for row in rows} == {"UNKNOWN_NOT_A_VERIFIED_POSITIVE_OR_NEGATIVE"}
    assert {row["annual_observation_status"] for row in rows} == {"NOT_VERIFIED_ANNUAL_OBSERVATION"}
    assert all(row["proxy_values_are_estimates"] == "1" for row in rows)
