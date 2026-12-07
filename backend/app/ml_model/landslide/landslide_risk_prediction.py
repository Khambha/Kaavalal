
import pandas as pd
import numpy as np
import joblib

from pathlib import Path

from sklearn.model_selection import GroupShuffleSplit
from sklearn.ensemble import RandomForestRegressor

from sklearn.metrics import (
    mean_absolute_error,
    mean_squared_error,
    r2_score
)

# ==========================================
# 1. LOAD DATASET
# ==========================================

folder_path = Path(__file__).resolve().parent

data = pd.read_csv(
    folder_path / "landslide_training_with_score.csv"
)

print("Total records:", len(data))
print("\nDataset preview:")
print(data.head())

# ==========================================
# 2. TARGET COLUMN
# ==========================================

target_column = "derived_susceptibility_score_0_100"

if target_column not in data.columns:
    raise ValueError("Target column is missing!")

data[target_column] = pd.to_numeric(
    data[target_column],
    errors="coerce"
)

data = data.dropna(subset=[target_column])

data = data[
    data[target_column].between(0, 100)
]

print("\nTarget column:", target_column)
print("Valid records:", len(data))

# ==========================================
# 3. INPUT FEATURES
# ==========================================

input_columns = [

    # Location and screening information
    "district",
    "screening_priority",

    # Historical and hotspot information
    "named_hotspot_count",
    "hotspot_reference_flag",
    "ksdma_gsi_2022_district_map_available",
    "western_ghats_landslide_screening_zone",
    "selected_fatal_events_2020_2024_in_research_sources",

    # Rainfall information
    "rainfall_24h_mm",
    "rainfall_72h_mm",
    "rainfall_7d_mm",

    # Geographical information
    "terrain_slope_mean_deg",
    "elevation_mean_m",
    "soil_moisture_mean",

    # Year
    "year"
]

for column in input_columns:

    if column not in data.columns:
        raise ValueError(
            "Missing input column: " + column
        )

print("\nAll input columns are available!")

# ==========================================
# 4. PREPARE X AND Y
# ==========================================

X = data[input_columns].copy()

Y = data[target_column].copy()

# Convert numeric columns

categorical_columns = [
    "district",
    "screening_priority"
]

for column in X.columns:

    if column not in categorical_columns:

        X[column] = pd.to_numeric(
            X[column],
            errors="coerce"
        )

X = X.replace(
    [np.inf, -np.inf],
    np.nan
)

# ==========================================
# 5. TRAIN TEST SPLIT
# ==========================================

# Keep all records of a constituency
# together to reduce data leakage.

splitter = GroupShuffleSplit(
    n_splits=1,
    test_size=0.20,
    random_state=42
)

train_indices, test_indices = next(
    splitter.split(
        X,
        Y,
        groups=data["constituency"]
    )
)

X_train = X.iloc[train_indices].copy()
X_test = X.iloc[test_indices].copy()

y_train = Y.iloc[train_indices].copy()
y_test = Y.iloc[test_indices].copy()

print("\nTraining records:", len(X_train))
print("Testing records:", len(X_test))

# ==========================================
# 6. ENCODE CATEGORICAL FEATURES
# ==========================================

X_train = pd.get_dummies(
    X_train,
    columns=categorical_columns,
    dtype=int
)

X_test = pd.get_dummies(
    X_test,
    columns=categorical_columns,
    dtype=int
)

# Make training and testing columns equal

X_test = X_test.reindex(
    columns=X_train.columns,
    fill_value=0
)

# ==========================================
# 7. HANDLE MISSING VALUES
# ==========================================

training_averages = X_train.mean()

X_train = X_train.fillna(
    training_averages
)

X_test = X_test.fillna(
    training_averages
)

X_train = X_train.fillna(0)
X_test = X_test.fillna(0)

# ==========================================
# 8. RANDOM FOREST REGRESSION
# ==========================================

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

print("\nLandslide model trained successfully!")

# ==========================================
# 9. MODEL PREDICTION
# ==========================================

predictions = model.predict(X_test)

predictions = np.clip(
    predictions,
    0,
    100
)

# ==========================================
# 10. MODEL EVALUATION
# ==========================================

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

print("\n========== MODEL PERFORMANCE ==========")

print("Mean Absolute Error:", round(mae, 2))

print("Mean Squared Error:", round(mse, 2))

print("Root Mean Squared Error:", round(rmse, 2))

print("R2 Score:", round(r2, 4))

# ==========================================
# 11. FEATURE IMPORTANCE
# ==========================================

importance = pd.DataFrame({

    "Feature": X_train.columns,

    "Importance": model.feature_importances_

})

importance = importance.sort_values(
    by="Importance",
    ascending=False
)

print("\n========== FEATURE IMPORTANCE ==========")

print(importance.to_string(index=False))

# ==========================================
# 12. SAVE TRAINED MODEL
# ==========================================

model_path = folder_path / "landslide_risk_model.pkl"

model_data = {

    "model": model,

    "feature_columns": X_train.columns.tolist(),

    "training_averages": training_averages,

    "target_column": target_column,

    "categorical_columns": categorical_columns,

    "input_columns": input_columns

}

joblib.dump(
    model_data,
    model_path
)

print("\nModel saved successfully!")

print("Saved location:", model_path)
