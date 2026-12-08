from pathlib import Path


BACKEND_DIR = Path(__file__).resolve().parents[1]
MODEL_DIR = BACKEND_DIR / "app" / "ml_model"


def test_current_trainers_use_the_replaced_model_datasets():
    expected = {
        "drought": ("drought_risk_prediction.py", "drought_training.csv", "drought_risk_model.pkl"),
        "flood": ("flood_risk_prediction.py", "flood_training.csv", "flood_risk_model.pkl"),
        "landslide": ("landslide_risk_prediction.py", "landslide_training_with_score.csv", "landslide_risk_model.pkl"),
    }

    for hazard, (script_name, dataset_name, model_name) in expected.items():
        folder = MODEL_DIR / hazard
        script = (folder / script_name).read_text(encoding="utf-8")
        assert (folder / dataset_name).is_file()
        assert (folder / model_name).is_file()
        assert dataset_name in script
        assert model_name in script


def test_obsolete_smote_training_and_holdout_files_are_not_runtime_dependencies():
    for hazard in ("drought", "flood", "landslide"):
        script = (MODEL_DIR / hazard / f"{hazard}_risk_prediction.py").read_text(encoding="utf-8")
        assert "synthetic_training" not in script
        assert "SMOTE_INTERPOLATED_SYNTHETIC" not in script
