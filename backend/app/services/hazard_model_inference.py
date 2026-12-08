"""District-level inference for the current proxy hazard model artifacts.

The saved regressors predict dataset-specific proxy scores, not observed
disaster probabilities. Missing live fields are imputed with training-set
means, and district results average constituency profiles from the same
unverified/proxy datasets used to train the artifacts.
"""

from __future__ import annotations

import csv
import logging
from collections import Counter, defaultdict
from functools import lru_cache
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd


MODEL_DIR = Path(__file__).resolve().parents[1] / "ml_model"
logger = logging.getLogger(__name__)

MODEL_FILES = {
    "flood": ("flood/flood_risk_model.pkl", "flood/flood_training.csv"),
    "landslide": ("landslide/landslide_risk_model.pkl", "landslide/landslide_training_with_score.csv"),
    "drought": ("drought/drought_risk_model.pkl", "drought/drought_training.csv"),
}

LIVE_FIELDS = {
    "flood": (
        "rainfall_1h_mm", "rainfall_24h_mm", "rainfall_72h_mm", "rainfall_7d_mm",
        "rainfall_30d_mm", "temperature_2m_c", "relative_humidity_2m_pct",
        "cloud_cover_pct", "wind_speed_10m_kmh", "soil_moisture",
    ),
    "landslide": (
        "rainfall_24h_mm", "rainfall_72h_mm", "rainfall_7d_mm", "soil_moisture_mean",
    ),
    "drought": (
        "rainfall_1h_mm", "rainfall_7d_mm", "rainfall_30d_mm", "rainfall_60d_mm",
        "rainfall_90d_mm", "rainfall_180d_mm", "temperature_2m_c",
        "relative_humidity_2m_pct", "evapotranspiration_mm", "soil_moisture",
    ),
}


def _district_key(value: Any) -> str:
    key = "".join(char for char in str(value or "").casefold() if char.isalpha())
    return {
        "kasargod": "kasaragod", "trivandrum": "thiruvananthapuram", "tvm": "thiruvananthapuram",
        "trichur": "thrissur", "eranakulam": "ernakulam", "wynad": "wayanad",
    }.get(key, key)


@lru_cache(maxsize=3)
def _load_bundle(hazard: str) -> dict[str, Any]:
    model_rel, _ = MODEL_FILES[hazard]
    bundle = joblib.load(MODEL_DIR / model_rel)
    if not isinstance(bundle, dict) or not hasattr(bundle.get("model"), "predict"):
        raise ValueError(f"Invalid {hazard} model bundle")
    return bundle


@lru_cache(maxsize=3)
def _load_profiles(hazard: str) -> dict[str, list[dict[str, Any]]]:
    _, data_rel = MODEL_FILES[hazard]
    path = MODEL_DIR / data_rel
    bundle = _load_bundle(hazard)
    input_columns = list(bundle.get("input_columns") or [])
    categorical = set(bundle.get("categorical_features") or bundle.get("categorical_columns") or [])
    wanted = set(input_columns) | categorical | {"district", "constituency"}
    grouped: dict[tuple[str, str], dict[str, list[str]]] = defaultdict(lambda: defaultdict(list))

    with path.open("r", encoding="utf-8-sig", newline="") as stream:
        for row in csv.DictReader(stream):
            district = _district_key(row.get("district"))
            if not district:
                continue
            constituency = str(row.get("constituency") or row.get("mapped_taluk") or district).strip()
            key = (district, constituency.casefold())
            for column in wanted:
                value = (row.get(column) or "").strip()
                if value:
                    grouped[key][column].append(value)

    profiles: dict[str, list[dict[str, Any]]] = defaultdict(list)
    numeric_fields = set(bundle.get("numeric_features") or input_columns) - categorical
    for (district, constituency), columns in grouped.items():
        profile: dict[str, Any] = {"district": district}
        for column, values in columns.items():
            if column in {"district", "constituency"} or column in categorical:
                profile[column] = Counter(values).most_common(1)[0][0]
                continue
            if column not in numeric_fields:
                continue
            numeric = []
            for value in values:
                try:
                    number = float(value)
                    if np.isfinite(number):
                        numeric.append(number)
                except (TypeError, ValueError):
                    continue
            if numeric:
                profile[column] = float(np.median(numeric))
        profiles[district].append(profile)
    return dict(profiles)


def _live_values(features: Any, hazard: str, factor: float) -> dict[str, Any]:
    rain_24 = features.rain_24h_mm
    rain_72 = features.rain_72h_mm
    rain_1h = features.rain_1h_mm
    values: dict[str, Any] = {
        "rainfall_1h_mm": rain_1h * factor if rain_1h is not None else None,
        "rainfall_24h_mm": rain_24 * factor if rain_24 is not None else None,
        "rainfall_72h_mm": rain_72 * factor if rain_72 is not None else None,
        "rainfall_7d_mm": features.rain_7d_mm,
        "rainfall_30d_mm": features.rain_30d_mm,
        "rainfall_60d_mm": features.rain_60d_mm,
        "rainfall_90d_mm": features.rain_90d_mm or features.precip_90d_mm,
        "rainfall_180d_mm": features.rain_180d_mm,
        "temperature_2m_c": features.temperature_2m_c,
        "avg_max_temp_c": features.temperature_max_24h_c,
        "relative_humidity_2m_pct": features.relative_humidity_2m_pct,
        "cloud_cover_pct": features.cloud_cover_pct,
        "wind_speed_10m_kmh": features.wind_speed_10m_kmh,
        "soil_moisture": features.recent_soil_moisture_surface or features.soil_moisture_0_7cm,
        "soil_moisture_mean": features.recent_soil_moisture_surface or features.soil_moisture_0_7cm,
        "evapotranspiration_mm": features.et0_30d_mm or features.et0_90d_mm,
        "year": pd.Timestamp.now(tz="Asia/Kolkata").year,
        "date_month": pd.Timestamp.now(tz="Asia/Kolkata").month,
        "latitude": features.latitude,
        "longitude": features.longitude,
    }
    if features.precip_90d_mm is not None and features.et0_90d_mm and features.et0_90d_mm > 0:
        values["rainfall_deficit_pct"] = (features.et0_90d_mm - features.precip_90d_mm) / features.et0_90d_mm * 100
    if hazard == "flood":
        # The trainer uses observed/antecedent weather fields, not forecast
        # variables, to estimate its next-24-hour proxy target.
        pass
    elif hazard == "drought":
        # Drought scenarios perturb the observed rolling rainfall windows; this
        # is a sensitivity exercise, not a 30/90-day operational forecast.
        for key in ("rainfall_1h_mm", "rainfall_7d_mm", "rainfall_30d_mm", "rainfall_60d_mm", "rainfall_90d_mm", "rainfall_180d_mm"):
            if values.get(key) is not None:
                values[key] *= factor
        if features.rain_7d_mm is not None:
            values["rainfall_1h_mm"] = features.rain_7d_mm / 168.0 * factor
    return values


def predict_proxy_scenarios(features: Any, hazard: str, factors: list[float]) -> dict[str, Any] | None:
    """Predict lower/baseline/upper proxy scores for one district.

    Each prediction runs across the district's constituency reference profiles;
    weather fields available from Open-Meteo replace historical profile values.
    Missing fields are mean-imputed exactly as in each training script.
    """
    if hazard not in MODEL_FILES:
        return None
    try:
        bundle = _load_bundle(hazard)
        district = _district_key(features.location_name)
        profiles = _load_profiles(hazard).get(district, [])
        if not profiles:
            return None
        categorical = list(bundle.get("categorical_features") or bundle.get("categorical_columns") or [])
        input_columns = list(bundle.get("input_columns") or [])
        feature_columns = list(bundle["feature_columns"])
        training_averages = bundle.get("training_averages")
        scenarios = []
        base_live = _live_values(features, hazard, 1.0)
        live_fields = LIVE_FIELDS[hazard]
        live_coverage = round(100 * sum(base_live.get(key) is not None for key in live_fields) / len(live_fields))
        missing_live = [key for key in live_fields if base_live.get(key) is None]
        imputed_fields: set[str] = set()
        if live_coverage < 40:
            return None

        for factor in factors:
            live = _live_values(features, hazard, float(factor))
            records = []
            for profile in profiles:
                row = dict(profile)
                for key, value in live.items():
                    if value is not None:
                        row[key] = value
                row.setdefault("district", profile.get("district", district))
                raw_columns = list(dict.fromkeys(input_columns + categorical))
                records.append({key: row.get(key) for key in raw_columns})

            raw_columns = list(dict.fromkeys(input_columns + categorical))
            frame = pd.DataFrame(records, columns=raw_columns)
            imputed_fields.update(
                column for column in raw_columns
                if column in frame and frame[column].isna().any()
            )
            for column in categorical:
                if column in frame:
                    frame[column] = frame[column].astype("string")
            encoded = pd.get_dummies(frame, columns=[c for c in categorical if c in frame], dtype=int)
            encoded = encoded.reindex(columns=feature_columns, fill_value=0)
            if training_averages is not None:
                averages = pd.Series(training_averages).reindex(feature_columns)
                encoded = encoded.fillna(averages)
            encoded = encoded.replace([np.inf, -np.inf], np.nan).fillna(0)
            predictions = np.asarray(bundle["model"].predict(encoded), dtype=float)
            predictions = np.clip(predictions, 0, 100)
            scenarios.append({
                "index": round(float(np.mean(predictions)), 1),
                "profile_count": len(predictions),
                "precipitation_factor": round(float(factor), 2),
            })

        metrics = bundle.get("metrics") or {}
        target = bundle.get("target_column")
        horizon = bundle.get("prediction_horizon_hours")
        return {
            "score": scenarios[1]["index"] if len(scenarios) == 3 else scenarios[0]["index"],
            "scenarios": scenarios,
            "input_coverage_score": live_coverage,
            "missing_live_fields": missing_live,
            "training_mean_imputed_fields": sorted(imputed_fields),
            "profile_count": len(profiles),
            "target_column": target,
            "model_type": bundle.get("model_type", type(bundle["model"]).__name__),
            "data_kind": bundle.get("data_kind", "proxy_or_susceptibility"),
            "prediction_horizon_hours": horizon,
            "training_metrics": metrics,
            "semantics": "MODEL_PROXY_INDEX_NOT_PROBABILITY",
            "warning": bundle.get("warning", "Proxy score; not a validated disaster probability."),
        }
    except Exception:
        logger.exception("Updated %s proxy model inference failed", hazard)
        return None
