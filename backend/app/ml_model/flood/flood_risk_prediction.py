
"""
Train the Kerala flood 24-hour risk-score regression model.

Kaavalal demo model.
The target is a derived proxy score, NOT a verified flood
occurrence label or an operational flood probability.
"""

from pathlib import Path

import joblib
import numpy as np
import pandas as pd

from sklearn.ensemble import RandomForestRegressor
from sklearn.model_selection import GroupShuffleSplit
from sklearn.metrics import (
    mean_absolute_error,
    mean_squared_error,
    r2_score
)

# ==========================================
# 1. FILE PATHS
# ==========================================

FOLDER_PATH = Path(__file__).resolve().parent

DATASET_PATH = FOLDER_PATH / "flood_training.csv"

MODEL_PATH = FOLDER_PATH / "flood_risk_model.pkl"

# ==========================================
# 2. TARGET COLUMN
# ==========================================

TARGET_COLUMN = "flood_risk_score_next_24h_proxy_0_100"

# ==========================================
# 3. INPUT FEATURES
# ==========================================

NUMERIC_FEATURES = [

    # Rainfall
    "rainfall_1h_mm",
    "rainfall_24h_mm",
    "rainfall_72h_mm",
    "rainfall_7d_mm",
    "rainfall_30d_mm",

    # Weather
    "temperature_2m_c",
    "relative_humidity_2m_pct",
    "cloud_cover_pct",
    "wind_speed_10m_kmh",

    # Soil and river
    "soil_moisture",
    "river_water_level_m",
    "distance_to_river_m",

    # Geographical information
    "elevation_m",
    "slope_deg",
    "latitude",
    "longitude",

    # Historical flood information
    "historical_flood_event_count",

    # Floodplain and waterbody information
    "taluk_floodplain_area_sq_km",
    "taluk_waterbody_area_sq_km",
    "taluk_flood_prone_pct",
    "district_flood_prone_area_km2_research",
    "district_flood_area_relative_score_0_100",
    "researched_priority_taluk_match",

    # Year
    "year"
]

CATEGORICAL_FEATURES = [

    "district",
    "mapped_taluk",
    "physio_class",
    "land_use_land_cover"

]

FEATURE_COLUMNS = NUMERIC_FEATURES + CATEGORICAL_FEATURES

# ==========================================
# 4. LOAD DATASET
# ==========================================

def load_data():

    if not DATASET_PATH.exists():
        raise FileNotFoundError(
            f"Dataset not found: {DATASET_PATH}"
        )

    data = pd.read_csv(DATASET_PATH)

    print("Total records:", len(data))

    print("\nDataset preview:")
    print(data.head())

    required_columns = (
        FEATURE_COLUMNS
        + [TARGET_COLUMN, "constituency"]
    )

    missing_columns = [
        column
        for column in required_columns
        if column not in data.columns
    ]

    if missing_columns:
        raise ValueError(
            f"Missing columns: {missing_columns}"
        )

    # Ensure this script uses only the intended proxy dataset.
    if "target_status" not in data.columns:
        raise ValueError("Missing target_status column.")

    if not data["target_status"].astype(str).str.contains(
        "PROXY_ONLY_NOT_OBSERVED",
        case=False
    ).all():

        raise ValueError(
            "Unexpected target status. "
            "This script is intended for the proxy demo dataset."
        )

    print("\nTarget column:", TARGET_COLUMN)

    return data


# ==========================================
# 5. DATA PREPROCESSING
# ==========================================

def prepare_features(data):

    X = data[FEATURE_COLUMNS].copy()

    y = pd.to_numeric(
        data[TARGET_COLUMN],
        errors="coerce"
    )

    # Convert numerical features
    for column in NUMERIC_FEATURES:

        X[column] = pd.to_numeric(
            X[column],
            errors="coerce"
        )

    X = X.replace(
        [np.inf, -np.inf],
        np.nan
    )

    # Extract date information
    date = pd.to_datetime(
        data["date"],
        errors="coerce"
    )

    X["date_month"] = date.dt.month

    # Keep target within 0-100
    valid = (
        y.notna()
        & y.between(0, 100)
        & data["constituency"].notna()
    )

    X = X.loc[valid].copy()
    y = y.loc[valid].copy()
    groups = data.loc[valid, "constituency"].copy()

    print("\nValid records:", len(X))

    print("\nAll required features prepared!")

    return X, y, groups


# ==========================================
# 6. TRAIN TEST SPLIT
# ==========================================

def split_data(X, y, groups):

    splitter = GroupShuffleSplit(
        n_splits=1,
        test_size=0.20,
        random_state=42
    )

    train_indices, test_indices = next(
        splitter.split(X, y, groups)
    )

    X_train = X.iloc[train_indices].copy()

    X_test = X.iloc[test_indices].copy()

    y_train = y.iloc[train_indices].copy()

    y_test = y.iloc[test_indices].copy()

    print("\nTraining records:", len(X_train))

    print("Testing records:", len(X_test))

    print(
        "Training constituencies:",
        groups.iloc[train_indices].nunique()
    )

    print(
        "Testing constituencies:",
        groups.iloc[test_indices].nunique()
    )

    return X_train, X_test, y_train, y_test


# ==========================================
# 7. ENCODE CATEGORICAL FEATURES
# ==========================================

def encode_features(X_train, X_test):

    X_train = pd.get_dummies(
        X_train,
        columns=CATEGORICAL_FEATURES,
        dtype=int
    )

    X_test = pd.get_dummies(
        X_test,
        columns=CATEGORICAL_FEATURES,
        dtype=int
    )

    # Align test features with training features

    X_test = X_test.reindex(
        columns=X_train.columns,
        fill_value=0
    )

    return X_train, X_test


# ==========================================
# 8. HANDLE MISSING VALUES
# ==========================================

def handle_missing_values(X_train, X_test):

    training_averages = X_train.mean()

    X_train = X_train.fillna(
        training_averages
    )

    X_test = X_test.fillna(
        training_averages
    )

    X_train = X_train.fillna(0)

    X_test = X_test.fillna(0)

    return X_train, X_test, training_averages


# ==========================================
# 9. RANDOM FOREST REGRESSION
# ==========================================

def train_model(X_train, y_train):

    model = RandomForestRegressor(

        n_estimators=200,

        max_depth=15,

        min_samples_split=2,

        min_samples_leaf=1,

        random_state=42,

        n_jobs=-1

    )

    model.fit(
        X_train,
        y_train
    )

    print("\nFlood Random Forest model trained successfully!")

    return model


# ==========================================
# 10. MODEL EVALUATION
# ==========================================

def evaluate_model(model, X_test, y_test):

    predictions = model.predict(X_test)

    predictions = np.clip(
        predictions,
        0,
        100
    )

    mae = mean_absolute_error(
        y_test,
        predictions
    )

    mse = mean_squared_error(
        y_test,
        predictions
    )

    rmse = np.sqrt(mse)

    r2 = r2_score(
        y_test,
        predictions
    )

    print("\n========== FLOOD MODEL PERFORMANCE ==========")

    print("Mean Absolute Error:", round(mae, 2))

    print("Mean Squared Error:", round(mse, 2))

    print("Root Mean Squared Error:", round(rmse, 2))

    print("R2 Score:", round(r2, 4))

    return predictions, {
        "mae": float(mae),
        "mse": float(mse),
        "rmse": float(rmse),
        "r2": float(r2)
    }


# ==========================================
# 11. FEATURE IMPORTANCE
# ==========================================

def show_feature_importance(model, X_train):

    importance = pd.DataFrame({

        "Feature": X_train.columns,

        "Importance": model.feature_importances_

    })

    importance = importance.sort_values(
        by="Importance",
        ascending=False
    )

    print("\n========== FEATURE IMPORTANCE ==========")

    print(
        importance.to_string(index=False)
    )

    return importance


# ==========================================
# 12. SAVE TRAINED MODEL
# ==========================================

def save_model(
    model,
    X_train,
    training_averages,
    metrics
):

    model_data = {

        "model": model,

        "feature_columns": X_train.columns.tolist(),

        "training_averages": training_averages,

        "numeric_features": NUMERIC_FEATURES,

        "categorical_features": CATEGORICAL_FEATURES,

        "input_columns": FEATURE_COLUMNS,

        "target_column": TARGET_COLUMN,

        "prediction_horizon_hours": 24,

        "model_type": "RandomForestRegressor",

        "data_kind": "proxy_demo",

        "metrics": metrics,

        "warning": (
            "This model learns a derived proxy risk score. "
            "It does not predict verified flood occurrence "
            "or provide validated flood probabilities."
        )

    }

    joblib.dump(
        model_data,
        MODEL_PATH
    )

    print("\nModel saved successfully!")

    print("Saved location:", MODEL_PATH)


# ==========================================
# 13. MAIN FUNCTION
# ==========================================

def main():

    data = load_data()

    X, y, groups = prepare_features(data)

    X_train, X_test, y_train, y_test = split_data(
        X,
        y,
        groups
    )

    X_train, X_test = encode_features(
        X_train,
        X_test
    )

    X_train, X_test, training_averages = handle_missing_values(
        X_train,
        X_test
    )

    model = train_model(
        X_train,
        y_train
    )

    predictions, metrics = evaluate_model(
        model,
        X_test,
        y_test
    )

    show_feature_importance(
        model,
        X_train
    )

    save_model(
        model,
        X_train,
        training_averages,
        metrics
    )


if __name__ == "__main__":

    main()
