from datetime import datetime, timezone

from app.services.feature_pipeline import HazardFeatures
from app.services import risk_engine
from app.services.scenario_risk import build_scenario_indices


def test_updated_proxy_models_feed_map_indices_for_all_three_hazards(monkeypatch):
    features = HazardFeatures(
        location_name="Kasaragod",
        latitude=12.51,
        longitude=74.98,
        rain_24h_mm=12,
        rain_72h_mm=35,
        rain_3d_mm=35,
        rain_7d_mm=78,
        rain_14d_mm=120,
        rain_30d_mm=250,
        rain_60d_mm=510,
        rain_90d_mm=760,
        rain_180d_mm=1400,
        rain_1h_mm=1.3,
        forecast_rain_24h_mm=18,
        forecast_rain_72h_mm=52,
        max_hourly_intensity_mm=4.5,
        temperature_2m_c=29,
        temperature_max_24h_c=32,
        relative_humidity_2m_pct=72,
        cloud_cover_pct=60,
        wind_speed_10m_kmh=11,
        et0_30d_mm=125,
        soil_moisture_0_7cm=0.27,
        soil_moisture_7_28cm=0.31,
        recent_soil_moisture_surface=0.27,
        precip_30d_mm=250,
        et0_90d_mm=370,
        precip_90d_mm=760,
        recent_precip_5d_mm=40,
        recent_et0_5d_mm=20,
        cdd_count=0,
        api_14d=55,
        seasonal_precip_30d_mm=230,
        seasonal_et0_30d_mm=125,
        seasonal_precip_90d_mm=700,
        seasonal_et0_90d_mm=370,
        feature_completeness_ratio=0.9,
        weather_fetched_at_utc=datetime.now(timezone.utc),
    )

    result = build_scenario_indices(features)

    assert set(result["model_hazards_used"]) == {"flood", "landslide", "drought"}
    assert result["score"] is not None
    for hazard, output in result["hazards"].items():
        assert output["model_status"] == "UPDATED_PROXY_MODEL"
        assert output["model_proxy"]["semantics"] == "MODEL_PROXY_INDEX_NOT_PROBABILITY"
        assert output["model_proxy"]["profile_count"] > 0
        assert output["confidence"] == "LOW"
        assert len(output["scenarios"]) == 3
        assert 0 <= output["score"] <= 100

    monkeypatch.setattr(risk_engine, "build_hazard_features", lambda *_args: (features, {"limitations": []}))
    map_payload = risk_engine.assess_location(991208, "Kasaragod", 12.51, 74.98)

    assert map_payload["status"] == "EXPERIMENTAL_INDEX"
    assert map_payload["score_semantics"] == "EXPERIMENTAL_INDEX_NOT_PROBABILITY"
    assert map_payload["metadata"]["source"] == "UPDATED_PROXY_ML_SCENARIOS"
    assert map_payload["preparedness_index"]["model_hazards_used"] == ["flood", "landslide", "drought"]
    assert map_payload["hazards"]["flood"]["probability"] is None
