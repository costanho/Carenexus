"""
Model Management API - Add/manage diseases incrementally
"""

from fastapi import APIRouter, File, UploadFile, HTTPException, BackgroundTasks
from typing import List
import json
from pathlib import Path
import zipfile
import shutil

from app.services import incremental_vision

router = APIRouter(prefix="/model", tags=["Model Management"])


@router.post("/initialize")
async def initialize_model(diseases: List[str]):
    """
    Initialize model with initial set of diseases.
    Call this ONCE before adding any diseases.

    Args:
        diseases: List of initial disease names
                 e.g., ["Tuberculosis", "Pneumonia", "Normal"]

    Returns:
        {
            "status": "initialized",
            "diseases": [...],
            "model_path": "..."
        }
    """
    if len(diseases) < 2:
        raise HTTPException(status_code=400, detail="Need at least 2 diseases")

    try:
        model_path = incremental_vision.initialize_model(diseases)
        return {
            "status": "initialized",
            "diseases": diseases,
            "num_diseases": len(diseases),
            "model_path": model_path
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/add-disease")
async def add_disease(
    disease_name: str,
    images: List[UploadFile] = File(...),
    epochs: int = 20,
    batch_size: int = 32,
    background_tasks: BackgroundTasks = None
):
    """
    Add a new disease to the model without retraining on existing diseases.

    Args:
        disease_name: Name of new disease to add
        images: Uploaded X-ray images for new disease (min 30 images recommended)
        epochs: Training epochs for new disease (default: 20)
        batch_size: Batch size for training (default: 32)

    Returns:
        {
            "status": "training",
            "disease": "new_disease_name",
            "images_received": 50,
            "task_id": "..."
        }

    Response will be returned immediately, training happens in background.
    """

    # Validate
    registry = incremental_vision.load_registry()
    current_diseases = registry.get("diseases", [])

    if not current_diseases:
        raise HTTPException(
            status_code=400,
            detail="Model not initialized. Call /model/initialize first."
        )

    if disease_name in current_diseases:
        raise HTTPException(
            status_code=400,
            detail=f"Disease '{disease_name}' already exists"
        )

    if len(images) < 10:
        raise HTTPException(
            status_code=400,
            detail=f"Need at least 10 images, got {len(images)}"
        )

    # Save uploaded images to temp directory
    temp_dir = Path(f"/tmp/{disease_name}")
    temp_dir.mkdir(parents=True, exist_ok=True)

    for img_file in images:
        content = await img_file.read()
        img_path = temp_dir / img_file.filename
        with open(img_path, 'wb') as f:
            f.write(content)

    # Queue background training
    if background_tasks:
        background_tasks.add_task(
            _train_new_disease,
            disease_name,
            str(temp_dir),
            epochs,
            batch_size
        )

    return {
        "status": "training_queued",
        "disease": disease_name,
        "images_received": len(images),
        "epochs": epochs,
        "message": "Training started in background. Check status with GET /model/info"
    }


async def _train_new_disease(disease_name: str, images_dir: str, epochs: int, batch_size: int):
    """Background task to train new disease"""
    try:
        print(f"\n[BACKGROUND] Starting training for {disease_name}...")
        incremental_vision.add_disease(
            disease_name=disease_name,
            train_data_dir=images_dir,
            epochs=epochs,
            batch_size=batch_size,
            lr=0.0005  # Lower LR for incremental learning
        )
        print(f"[BACKGROUND] ✓ Completed training for {disease_name}")

        # Cleanup
        shutil.rmtree(images_dir, ignore_errors=True)
    except Exception as e:
        print(f"[BACKGROUND] ✗ Error training {disease_name}: {e}")


@router.get("/info")
async def get_model_info():
    """Get current model information and disease list"""
    try:
        info = incremental_vision.get_model_info()
        return info
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/diseases")
async def list_diseases():
    """Get list of all diseases in current model"""
    try:
        diseases = incremental_vision.get_current_diseases()
        return {
            "diseases": diseases,
            "total": len(diseases)
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/add-disease-zip")
async def add_disease_from_zip(
    disease_name: str,
    zip_file: UploadFile = File(...),
    epochs: int = 20,
    batch_size: int = 32,
    background_tasks: BackgroundTasks = None
):
    """
    Add disease from a ZIP file containing images.

    The ZIP should contain images directly (not in subdirectories):
        images.zip
        ├── image_001.jpg
        ├── image_002.jpg
        └── ...

    Args:
        disease_name: Name of new disease
        zip_file: ZIP file with images
        epochs: Training epochs
        batch_size: Batch size
    """

    # Save ZIP
    zip_path = Path(f"/tmp/{disease_name}.zip")
    zip_path.parent.mkdir(exist_ok=True)

    with open(zip_path, 'wb') as f:
        content = await zip_file.read()
        f.write(content)

    # Extract
    extract_dir = Path(f"/tmp/{disease_name}_extracted")
    extract_dir.mkdir(exist_ok=True)

    with zipfile.ZipFile(zip_path, 'r') as zip_ref:
        zip_ref.extractall(extract_dir)

    # Find images (they might be in subdirectories)
    image_files = list(extract_dir.glob("**/*.jpg")) + list(extract_dir.glob("**/*.png"))
    if not image_files:
        raise HTTPException(status_code=400, detail="No images found in ZIP")

    # Move all images to root of extract_dir
    for img_file in image_files:
        shutil.move(str(img_file), extract_dir / img_file.name)

    # Queue training
    if background_tasks:
        background_tasks.add_task(
            _train_new_disease,
            disease_name,
            str(extract_dir),
            epochs,
            batch_size
        )

    return {
        "status": "training_queued",
        "disease": disease_name,
        "images_found": len(image_files),
        "epochs": epochs,
        "message": "Training started. Check /model/info for status"
    }


@router.get("/versions")
async def list_model_versions():
    """List all saved model versions and what diseases they support"""
    try:
        registry = incremental_vision.load_registry()
        versions = {}

        for version_name, version_info in registry.get("versions", {}).items():
            versions[version_name] = {
                "diseases": version_info.get("diseases", []),
                "created_at": version_info.get("created_at"),
                "added_disease": version_info.get("added_disease"),
                "num_params": version_info.get("num_params")
            }

        return {
            "current_model": registry.get("current_model"),
            "current_diseases": registry.get("diseases"),
            "total_versions": len(versions),
            "versions": versions
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/rollback/{version_name}")
async def rollback_model(version_name: str):
    """
    Rollback to a previous model version.

    Args:
        version_name: Name of version to rollback to (e.g., "densenet_v2_diseases.pth")
    """
    try:
        registry = incremental_vision.load_registry()
        versions = registry.get("versions", {})

        if version_name not in versions:
            raise HTTPException(status_code=404, detail=f"Version not found: {version_name}")

        # Update current model
        registry['current_model'] = version_name
        old_diseases = registry.get("diseases", [])
        new_diseases = versions[version_name]["diseases"]
        registry['diseases'] = new_diseases

        incremental_vision.save_registry(registry)

        # Force reload model
        incremental_vision._MODEL = None
        incremental_vision._CURRENT_DISEASES = []
        incremental_vision.load_model(force_reload=True)

        return {
            "status": "rollback_successful",
            "version": version_name,
            "old_diseases": old_diseases,
            "new_diseases": new_diseases,
            "message": f"Rolled back from {len(old_diseases)} to {len(new_diseases)} diseases"
        }

    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
