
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
# 1. FILE PATHS
# ==========================================

folder_path = Path(__file__).resolve().parent

dataset_path = folder_path / "drought_training.csv"

model_path = folder_path / "drought_risk_model.pkl"


# ==========================================
# 2. LOAD DATASET
# ==========================================

data = pd.read_csv(dataset_path)

print("Total records:", len(data))

print("\nDataset preview:")
print(data.head())


# ==========================================
# 3. TARGET COLUMN
# ==========================================

target_column = "drought_risk_pct"

if target_column not in data.columns:

    raise ValueError("Target column is missing!")

print("\nTarget column:", target_column)


# ==========================================
# 4. INPUT FEATURES
# ==========================================

feature_columns = [

    "rainfall_1h_mm",
    "rainfall_7d_mm",
    "rainfall_30d_mm",
    "rainfall_60d_mm",
    "rainfall_90d_mm",
    "rainfall_180d_mm",

    "rainfall_deficit_pct",

    "temperature_2m_c",
    "temp_anomaly_c",
    "avg_max_temp_c",

    "relative_humidity_2m_pct",

    "evapotranspiration_mm",
    "soil_moisture",

    "vegetation_health_index",

    "groundwater_level_m",
    "reservoir_storage_pct",

    "drought_susceptibility_score",

    "historical_drought_event_count",

    "year"
]


# ==========================================
# 5. CHECK REQUIRED COLUMNS
# ==========================================

required_columns = (
    feature_columns
    + [target_column, "constituency", "district"]
)

for column in required_columns:

    if column not in data.columns:

        raise ValueError(
            "Missing column: " + column
        )

print("\nAll required columns are available!")


# ==========================================
# 6. DATA CLEANING
# ==========================================

data[target_column] = pd.to_numeric(
    data[target_column],
    errors="coerce"
)

for column in feature_columns:

    data[column] = pd.to_numeric(
        data[column],
        errors="coerce"
    )

data = data.replace(
    [np.inf, -np.inf],
    np.nan
)

data = data.dropna(
    subset=[
        target_column,
        "constituency",
        "district"
    ]
)

data = data[
    data[target_column].between(0, 100)
]

print("\nValid records:", len(data))


# ==========================================
# 7. PREPARE X AND Y
# ==========================================

X = data[feature_columns].copy()

Y = data[target_column].copy()

# District is categorical information.
X["district"] = data["district"].astype(str)

print("\nNumber of input features:", X.shape[1])


# ==========================================
# 8. TRAIN TEST SPLIT
# ==========================================

# Keep all records from one constituency
# in either training or testing.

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

print(
    "Training constituencies:",
    data.iloc[train_indices]["constituency"].nunique()
)

print(
    "Testing constituencies:",
    data.iloc[test_indices]["constituency"].nunique()
)


# ==========================================
# 9. ENCODE CATEGORICAL FEATURES
# ==========================================

X_train = pd.get_dummies(
    X_train,
    columns=["district"],
    dtype=int
)

X_test = pd.get_dummies(
    X_test,
    columns=["district"],
    dtype=int
)

# Align columns

X_test = X_test.reindex(
    columns=X_train.columns,
    fill_value=0
)


# ==========================================
# 10. HANDLE MISSING VALUES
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
# 11. RANDOM FOREST REGRESSION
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

print("\nDrought Random Forest model trained successfully!")


# ==========================================
# 12. MODEL PREDICTION
# ==========================================

y_pred = model.predict(X_test)

y_pred = np.clip(
    y_pred,
    0,
    100
)


# ==========================================
# 13. MODEL EVALUATION
# ==========================================

mae = mean_absolute_error(
    y_test,
    y_pred
)

mse = mean_squared_error(
    y_test,
    y_pred
)

rmse = np.sqrt(mse)

r2 = r2_score(
    y_test,
    y_pred
)

print("\n========== DROUGHT MODEL PERFORMANCE ==========")

print("Mean Absolute Error:", round(mae, 2))

print("Mean Squared Error:", round(mse, 2))

print("Root Mean Squared Error:", round(rmse, 2))

print("R2 Score:", round(r2, 4))


# ==========================================
# 14. FEATURE IMPORTANCE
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

print(
    importance.to_string(index=False)
)


# ==========================================
# 15. SAVE MODEL
# ==========================================

model_information = {

    "model": model,

    "feature_columns": X_train.columns.tolist(),

    "training_averages": training_averages,

    "input_columns": feature_columns,

    "target_column": target_column,

    "categorical_columns": ["district"],

    "model_type": "RandomForestRegressor",

    "metrics": {

        "mae": float(mae),

        "mse": float(mse),

        "rmse": float(rmse),

        "r2": float(r2)

    },

    "warning": (
        "The model predicts the dataset's drought_risk_pct "
        "score. Proxy inputs and derived targets do not "
        "establish verified drought probabilities."
    )

}

joblib.dump(
    model_information,
    model_path
)

print("\nDrought model saved successfully!")

print("Saved location:", model_path)
