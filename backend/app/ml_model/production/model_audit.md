# Kerala hazard model audit

Reviewed 2026-12-08 against the current model bundles, trainers, datasets, and
map inference path.

## Current map model inputs

| Hazard | Artifact and target | Training data and saved holdout metrics | Map interpretation |
|---|---|---|---|
| Flood | `flood/flood_risk_model.pkl`; `flood_risk_score_next_24h_proxy_0_100` | 1,260 proxy-only rows; MAE 3.08 and R² 0.917 on a constituency-grouped holdout | 24-hour proxy index; not observed flood probability |
| Landslide | `landslide/landslide_risk_model.pkl`; `derived_susceptibility_score_0_100` | 1,120 repeated district screening rows; MAE 0.42 and R² 0.994 on a constituency-grouped holdout | Static susceptibility screening index; the target is not a future landslide event |
| Drought | `drought/drought_risk_model.pkl`; `drought_risk_pct` | 1,260 score-proxy rows; MAE 0.24 and R² 0.9978 on a constituency-grouped holdout | Drought proxy index; target is not verified drought occurrence |

These metrics measure agreement with the training datasets' proxy targets. They
are not real-world accuracy estimates, probabilities, or evidence of forecast
calibration. The very high drought and landslide R² values are especially
consistent with reproducing constructed scores from their input fields.

## Map inference

The map uses the three current fitted regressors through
`app/services/hazard_model_inference.py`. Live Open-Meteo weather replaces
available weather fields; each district score averages its constituency
reference profiles. Missing fields use the same training means saved in the
model bundle. Lower, baseline, and upper rainfall-sensitivity cases are then
blended with the existing 60% model / 40% static susceptibility weighting when
a susceptibility value is available. The result remains an experimental index
out of 100, not a disaster chance or official warning. Confidence is kept LOW
because model labels and some reference profile fields are proxy/unverified.

For drought and landslide, labels are not consistently observed future events.
Flood targets are explicitly marked `PROXY_ONLY_NOT_OBSERVED`. Historical
validation files removed from the repository are not used as model targets.

## Operational limitations

- The proxy model outputs are not calibrated probabilities and should not
  trigger warnings or emergency dispatch automatically.
- Flood and drought input profiles contain modeled or derived values; geography
  is aggregated to constituency and then averaged to district for the map.
- Landslide training data explicitly mark annual observations as unverified and
  repeat district-level terrain/weather proxy fields across years.
- Input coverage is a data availability measure, not prediction accuracy.
- Operational probability models require sourced event dates, observed
  non-event periods, spatially appropriate features, chronological and
  unseen-district evaluation, and independent calibration.
