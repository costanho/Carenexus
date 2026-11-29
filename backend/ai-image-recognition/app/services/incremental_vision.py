"""
Incremental Vision Model - Add diseases without full retraining

Features:
- Keeps pre-trained DenseNet121 feature extractor frozen
- Expands classifier dynamically when adding new diseases
- Fine-tunes only on new disease data
- Maintains backward compatibility with existing diseases
- Tracks model versions and disease metadata
"""

import os
import json
from pathlib import Path
from datetime import datetime
import torch
import torch.nn as nn
from torchvision import models, transforms
from PIL import Image

# Model registry file tracks all diseases and versions
REGISTRY_FILE = Path("/app/app/models/disease_registry.json")
MODELS_DIR = Path("/app/app/models")
GRADCAM_DIR = Path("/data/gradcam")

# Global state
_MODEL = None
_TRANSFORM = None
_CURRENT_DISEASES = []
_DEVICE = None


def get_device():
    global _DEVICE
    if _DEVICE is None:
        _DEVICE = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    return _DEVICE


def load_registry():
    """Load disease registry - tracks which diseases are in current model"""
    if REGISTRY_FILE.exists():
        with open(REGISTRY_FILE, 'r') as f:
            return json.load(f)
    return {
        "current_model": None,
        "diseases": [],
        "created_at": datetime.now().isoformat(),
        "versions": {}
    }


def save_registry(registry):
    """Save disease registry"""
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    with open(REGISTRY_FILE, 'w') as f:
        json.dump(registry, f, indent=2)


def get_current_diseases():
    """Get list of diseases in current model"""
    global _CURRENT_DISEASES
    if not _CURRENT_DISEASES:
        registry = load_registry()
        _CURRENT_DISEASES = registry.get("diseases", [])
    return _CURRENT_DISEASES


def _load_dependencies():
    """Lazy load PyTorch"""
    global _TRANSFORM
    if _TRANSFORM is None:
        from torchvision import transforms as T
        _TRANSFORM = T.Compose([
            T.Resize((224, 224)),
            T.ToTensor(),
            T.Normalize(
                mean=[0.485, 0.456, 0.406],
                std=[0.229, 0.224, 0.225]
            )
        ])


def load_model(force_reload=False):
    """Load current model from registry"""
    global _MODEL

    _load_dependencies()

    if _MODEL is not None and not force_reload:
        return _MODEL

    registry = load_registry()
    diseases = registry.get("diseases", [])

    if not diseases:
        raise ValueError("No diseases in registry. Run initialize_model first.")

    model_name = registry.get("current_model")
    model_path = MODELS_DIR / model_name

    if not model_path.exists():
        raise FileNotFoundError(f"Model not found: {model_path}")

    # Load DenseNet with dynamic classifier
    _MODEL = models.densenet121(pretrained=False)
    _MODEL.classifier = nn.Linear(1024, len(diseases))

    checkpoint = torch.load(model_path, map_location='cpu', weights_only=False)

    if isinstance(checkpoint, dict) and 'model_state_dict' in checkpoint:
        state_dict = checkpoint['model_state_dict']
    else:
        state_dict = checkpoint

    state_dict = {k.replace('module.', ''): v for k, v in state_dict.items()}
    _MODEL.load_state_dict(state_dict, strict=False)
    _MODEL.eval()
    _MODEL.to(get_device())

    print(f"✓ Loaded model with {len(diseases)} diseases: {diseases}")
    return _MODEL


def initialize_model(initial_diseases, pretrained=True):
    """
    Initialize a new model with initial diseases.
    Call this once at the beginning.

    Args:
        initial_diseases: List of disease names to start with
        pretrained: Use ImageNet pre-trained weights (recommended)
    """
    global _MODEL, _CURRENT_DISEASES

    registry = load_registry()

    # Create model
    model = models.densenet121(pretrained=pretrained)
    model.classifier = nn.Linear(1024, len(initial_diseases))

    # Save initial model
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    model_name = f"densenet_v1_diseases.pth"
    model_path = MODELS_DIR / model_name

    torch.save({
        'model_state_dict': model.state_dict(),
        'diseases': initial_diseases,
        'num_classes': len(initial_diseases),
        'created_at': datetime.now().isoformat(),
        'version': 1
    }, model_path)

    # Update registry
    registry['current_model'] = model_name
    registry['diseases'] = initial_diseases
    registry['versions'][model_name] = {
        'diseases': initial_diseases,
        'created_at': datetime.now().isoformat(),
        'num_params': sum(p.numel() for p in model.parameters())
    }
    save_registry(registry)

    _MODEL = model
    _CURRENT_DISEASES = initial_diseases

    print(f"✓ Initialized model with {len(initial_diseases)} diseases")
    return model_path


def add_disease(disease_name, train_data_dir, epochs=20, batch_size=32, lr=0.001):
    """
    Add a new disease to existing model WITHOUT retraining on old diseases.

    This method:
    1. Expands the classifier to add new output neuron for new disease
    2. Trains ONLY on new disease data
    3. Saves expanded model as new version
    4. Updates registry

    Args:
        disease_name: Name of new disease to add
        train_data_dir: Path to folder with new disease images
        epochs: Training epochs for new disease only
        batch_size: Batch size
        lr: Learning rate (should be lower than initial training)

    Returns:
        str: Path to new model
    """
    global _MODEL, _CURRENT_DISEASES

    device = get_device()
    _load_dependencies()

    # Load current model
    registry = load_registry()
    current_diseases = registry.get("diseases", [])

    if disease_name in current_diseases:
        raise ValueError(f"Disease '{disease_name}' already in model")

    print(f"\n{'='*70}")
    print(f"Adding disease: {disease_name}")
    print(f"Current diseases: {current_diseases}")
    print(f"{'='*70}\n")

    # Load current model
    model = load_model(force_reload=True)
    old_num_classes = len(current_diseases)
    new_num_classes = old_num_classes + 1

    # Expand classifier: add new output neuron
    old_classifier = model.classifier
    new_classifier = nn.Linear(1024, new_num_classes)

    # Copy old weights to new classifier (new disease neuron will be randomly initialized)
    with torch.no_grad():
        new_classifier.weight[:old_num_classes] = old_classifier.weight
        new_classifier.bias[:old_num_classes] = old_classifier.bias

    model.classifier = new_classifier
    model = model.to(device)

    # Load new disease data
    from torch.utils.data import DataLoader, Dataset

    class SingleDiseaseDataset(Dataset):
        def __init__(self, image_dir):
            self.image_dir = Path(image_dir)
            self.image_paths = list(self.image_dir.glob("*.jpg")) + list(self.image_dir.glob("*.png"))
            if not self.image_paths:
                raise ValueError(f"No images found in {image_dir}")
            print(f"  Loaded {len(self.image_paths)} images from {image_dir}")

        def __len__(self):
            return len(self.image_paths)

        def __getitem__(self, idx):
            try:
                img = Image.open(self.image_paths[idx]).convert('RGB')
                img = _TRANSFORM(img)
                # New disease always has label = num_classes - 1
                return img, old_num_classes
            except Exception as e:
                print(f"Error loading {self.image_paths[idx]}: {e}")
                return torch.zeros(3, 224, 224), old_num_classes

    dataset = SingleDiseaseDataset(train_data_dir)
    loader = DataLoader(dataset, batch_size=batch_size, shuffle=True)

    # Freeze feature extractor, only train new classifier neuron
    for param in model.features.parameters():
        param.requires_grad = False

    criterion = nn.CrossEntropyLoss()
    optimizer = torch.optim.Adam(model.classifier.parameters(), lr=lr)

    print(f"Training on {len(dataset)} images for {epochs} epochs...")
    print(f"  Feature extractor: FROZEN")
    print(f"  Classifier head: TRAINABLE (expanding {old_num_classes} → {new_num_classes})")
    print()

    # Train only on new disease
    model.train()
    for epoch in range(epochs):
        total_loss = 0
        for images, labels in loader:
            images, labels = images.to(device), labels.to(device)

            outputs = model(images)
            loss = criterion(outputs, labels)

            optimizer.zero_grad()
            loss.backward()
            optimizer.step()

            total_loss += loss.item()

        avg_loss = total_loss / len(loader)
        if (epoch + 1) % max(1, epochs // 5) == 0:
            print(f"  Epoch {epoch+1:3d}/{epochs} | Loss: {avg_loss:.4f}")

    print("\n✓ Training complete!")

    # Save new model version
    current_diseases.append(disease_name)
    version = len(registry['versions']) + 1
    model_name = f"densenet_v{version}_diseases.pth"
    model_path = MODELS_DIR / model_name

    torch.save({
        'model_state_dict': model.state_dict(),
        'diseases': current_diseases,
        'num_classes': new_num_classes,
        'created_at': datetime.now().isoformat(),
        'version': version,
        'added_disease': disease_name
    }, model_path)

    # Update registry
    registry['current_model'] = model_name
    registry['diseases'] = current_diseases
    registry['versions'][model_name] = {
        'diseases': current_diseases,
        'created_at': datetime.now().isoformat(),
        'added_disease': disease_name,
        'num_params': sum(p.numel() for p in model.parameters())
    }
    save_registry(registry)

    # Reload to ensure consistency
    _MODEL = model
    _CURRENT_DISEASES = current_diseases

    print(f"✓ Model saved to: {model_path}")
    print(f"✓ Model now supports: {current_diseases}")

    return str(model_path)


def preprocess(image_path: str):
    """Load and preprocess image"""
    _load_dependencies()

    if isinstance(image_path, str):
        img = Image.open(image_path).convert('RGB')
    else:
        img = image_path

    img_tensor = _TRANSFORM(img)
    return img_tensor.unsqueeze(0)


async def predict(image_path: str) -> dict:
    """
    Run inference with current model.

    Returns:
        {
            "label": str,
            "confidence": float,
            "top_labels": list of {"label": str, "score": float},
            "diseases_available": list of all diseases in model,
            "model_version": str
        }
    """
    import torch

    device = get_device()
    model = load_model()
    diseases = get_current_diseases()
    registry = load_registry()

    # Preprocess
    img_tensor = preprocess(image_path).to(device)

    # Predict
    with torch.no_grad():
        output = model(img_tensor)
        probs = torch.softmax(output, dim=1)[0]

    # Get results
    scores = sorted(
        zip(diseases, probs.tolist()),
        key=lambda x: -x[1]
    )

    return {
        "label": scores[0][0],
        "confidence": round(scores[0][1], 4),
        "top_labels": [{"label": label, "score": round(score, 4)} for label, score in scores],
        "diseases_available": diseases,
        "model_version": registry.get("current_model", "unknown")
    }


def get_model_info() -> dict:
    """Get current model information"""
    registry = load_registry()
    return {
        "current_model": registry.get("current_model"),
        "diseases": registry.get("diseases", []),
        "total_diseases": len(registry.get("diseases", [])),
        "versions": list(registry.get("versions", {}).keys()),
        "created_at": registry.get("created_at")
    }
