#!/usr/bin/env python3
"""
Train a DenseNet121 model on custom X-ray disease classification.

Usage:
    python train_model.py --data_dir /path/to/dataset --diseases "Disease1,Disease2,Disease3"

Dataset structure expected:
    data_dir/
    ├── Disease1/
    │   ├── image1.jpg
    │   ├── image2.jpg
    │   └── ...
    ├── Disease2/
    │   ├── image1.jpg
    │   └── ...
    └── Disease3/
        └── ...
"""

import os
import argparse
import json
from pathlib import Path
from datetime import datetime
import torch
import torch.nn as nn
import torch.optim as optim
from torch.utils.data import DataLoader, Dataset
from torchvision import models, transforms
from PIL import Image
import numpy as np
from sklearn.metrics import accuracy_score, precision_score, recall_score, f1_score
import shutil


class XRayDataset(Dataset):
    """Load X-ray images and labels from directory structure"""

    def __init__(self, data_dir, diseases, transform=None, train=True, train_split=0.8):
        self.data_dir = Path(data_dir)
        self.diseases = diseases
        self.disease_to_idx = {d: i for i, d in enumerate(diseases)}
        self.transform = transform
        self.train = train
        self.train_split = train_split
        self.images = []
        self.labels = []

        # Load image paths and labels
        for disease in diseases:
            disease_dir = self.data_dir / disease
            if not disease_dir.exists():
                print(f"Warning: Disease directory not found: {disease_dir}")
                continue

            image_files = list(disease_dir.glob("*.jpg")) + list(disease_dir.glob("*.png"))
            print(f"Found {len(image_files)} images for {disease}")

            for img_path in image_files:
                self.images.append(str(img_path))
                self.labels.append(self.disease_to_idx[disease])

        # Split into train/val
        indices = np.arange(len(self.images))
        split_idx = int(len(indices) * train_split)

        if train:
            self.images = [self.images[i] for i in indices[:split_idx]]
            self.labels = [self.labels[i] for i in indices[:split_idx]]
        else:
            self.images = [self.images[i] for i in indices[split_idx:]]
            self.labels = [self.labels[i] for i in indices[split_idx:]]

        print(f"Loaded {len(self.images)} {'train' if train else 'val'} images")

    def __len__(self):
        return len(self.images)

    def __getitem__(self, idx):
        try:
            img = Image.open(self.images[idx]).convert('RGB')
            if self.transform:
                img = self.transform(img)
            label = self.labels[idx]
            return img, label
        except Exception as e:
            print(f"Error loading image {self.images[idx]}: {e}")
            # Return a blank image on error
            return torch.zeros(3, 224, 224), 0


def train_epoch(model, train_loader, criterion, optimizer, device):
    """Train for one epoch"""
    model.train()
    running_loss = 0.0
    all_preds = []
    all_labels = []

    for images, labels in train_loader:
        images, labels = images.to(device), labels.to(device)

        # Forward pass
        outputs = model(images)
        loss = criterion(outputs, labels)

        # Backward pass
        optimizer.zero_grad()
        loss.backward()
        optimizer.step()

        running_loss += loss.item()

        # Track predictions
        preds = torch.argmax(outputs, dim=1)
        all_preds.extend(preds.cpu().numpy())
        all_labels.extend(labels.cpu().numpy())

    avg_loss = running_loss / len(train_loader)
    accuracy = accuracy_score(all_labels, all_preds)

    return avg_loss, accuracy


def validate(model, val_loader, criterion, device):
    """Validate model"""
    model.eval()
    running_loss = 0.0
    all_preds = []
    all_labels = []

    with torch.no_grad():
        for images, labels in val_loader:
            images, labels = images.to(device), labels.to(device)

            outputs = model(images)
            loss = criterion(outputs, labels)
            running_loss += loss.item()

            preds = torch.argmax(outputs, dim=1)
            all_preds.extend(preds.cpu().numpy())
            all_labels.extend(labels.cpu().numpy())

    avg_loss = running_loss / len(val_loader)
    accuracy = accuracy_score(all_labels, all_preds)
    precision = precision_score(all_labels, all_preds, average='weighted', zero_division=0)
    recall = recall_score(all_labels, all_preds, average='weighted', zero_division=0)
    f1 = f1_score(all_labels, all_preds, average='weighted', zero_division=0)

    return avg_loss, accuracy, precision, recall, f1


def train_model(data_dir, diseases, epochs=50, batch_size=32, learning_rate=0.001,
                output_dir="app/models", device=None):
    """
    Train a DenseNet121 model on custom disease dataset

    Args:
        data_dir: Path to dataset directory
        diseases: List of disease names (folder names)
        epochs: Number of training epochs
        batch_size: Batch size for training
        learning_rate: Learning rate for optimizer
        output_dir: Where to save the model
        device: torch device (auto-detect if None)
    """

    if device is None:
        device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

    print(f"Using device: {device}")
    print(f"Training with diseases: {diseases}")
    print(f"Number of classes: {len(diseases)}")

    # Data augmentation & normalization
    train_transform = transforms.Compose([
        transforms.Resize((224, 224)),
        transforms.RandomHorizontalFlip(),
        transforms.RandomRotation(10),
        transforms.ColorJitter(brightness=0.2, contrast=0.2),
        transforms.ToTensor(),
        transforms.Normalize(
            mean=[0.485, 0.456, 0.406],
            std=[0.229, 0.224, 0.225]
        )
    ])

    val_transform = transforms.Compose([
        transforms.Resize((224, 224)),
        transforms.ToTensor(),
        transforms.Normalize(
            mean=[0.485, 0.456, 0.406],
            std=[0.229, 0.224, 0.225]
        )
    ])

    # Load datasets
    print("Loading datasets...")
    train_dataset = XRayDataset(data_dir, diseases, train_transform, train=True)
    val_dataset = XRayDataset(data_dir, diseases, val_transform, train=False)

    if len(train_dataset) == 0:
        raise ValueError("No training images found. Check data_dir structure.")

    train_loader = DataLoader(train_dataset, batch_size=batch_size, shuffle=True)
    val_loader = DataLoader(val_dataset, batch_size=batch_size, shuffle=False)

    # Create model
    print("Creating model...")
    model = models.densenet121(pretrained=True)
    num_features = model.classifier.in_features
    model.classifier = nn.Linear(num_features, len(diseases))
    model = model.to(device)

    # Loss & optimizer
    criterion = nn.CrossEntropyLoss()
    optimizer = optim.Adam(model.parameters(), lr=learning_rate)
    scheduler = optim.lr_scheduler.ReduceLROnPlateau(
        optimizer, mode='min', factor=0.5, patience=5, verbose=True
    )

    # Training loop
    best_val_loss = float('inf')
    best_model_state = None
    history = {
        'train_loss': [],
        'train_acc': [],
        'val_loss': [],
        'val_acc': [],
        'val_precision': [],
        'val_recall': [],
        'val_f1': []
    }

    print(f"Starting training for {epochs} epochs...")
    print("-" * 80)

    for epoch in range(epochs):
        train_loss, train_acc = train_epoch(model, train_loader, criterion, optimizer, device)
        val_loss, val_acc, val_prec, val_rec, val_f1 = validate(model, val_loader, criterion, device)

        history['train_loss'].append(train_loss)
        history['train_acc'].append(train_acc)
        history['val_loss'].append(val_loss)
        history['val_acc'].append(val_acc)
        history['val_precision'].append(val_prec)
        history['val_recall'].append(val_rec)
        history['val_f1'].append(val_f1)

        scheduler.step(val_loss)

        if (epoch + 1) % 5 == 0 or epoch == 0:
            print(f"Epoch {epoch+1:3d}/{epochs} | "
                  f"Train Loss: {train_loss:.4f} Acc: {train_acc:.4f} | "
                  f"Val Loss: {val_loss:.4f} Acc: {val_acc:.4f} F1: {val_f1:.4f}")

        # Save best model
        if val_loss < best_val_loss:
            best_val_loss = val_loss
            best_model_state = model.state_dict()
            print(f"  → New best validation loss: {val_loss:.4f}")

    print("-" * 80)
    print("Training complete!")

    # Save model
    os.makedirs(output_dir, exist_ok=True)

    num_diseases = len(diseases)
    model_path = Path(output_dir) / f"best_model_{num_diseases}_diseases.pth"

    torch.save({
        'model_state_dict': best_model_state,
        'diseases': diseases,
        'num_classes': len(diseases),
        'training_date': datetime.now().isoformat(),
        'hyperparameters': {
            'epochs': epochs,
            'batch_size': batch_size,
            'learning_rate': learning_rate
        },
        'metrics': {
            'best_val_loss': best_val_loss,
            'best_val_acc': max(history['val_acc']),
            'best_val_f1': max(history['val_f1'])
        }
    }, model_path)

    print(f"✓ Model saved to: {model_path}")

    # Save training history
    history_path = Path(output_dir) / f"training_history_{num_diseases}_diseases.json"
    with open(history_path, 'w') as f:
        json.dump(history, f, indent=2)
    print(f"✓ Training history saved to: {history_path}")

    # Update vision.py with new labels
    update_vision_service(diseases, output_dir)

    return model_path, history


def update_vision_service(diseases, model_dir):
    """Update app/services/vision.py with new disease labels and model path"""

    vision_path = Path("app/services/vision.py")
    if not vision_path.exists():
        print(f"Warning: {vision_path} not found, skipping auto-update")
        return

    # Read current file
    with open(vision_path, 'r') as f:
        content = f.read()

    # Update LABELS
    diseases_str = ', '.join([f'"{d}"' for d in diseases])
    new_labels = f"LABELS = [\n    {diseases_str}\n]"

    import re
    content = re.sub(
        r'LABELS = \[[\s\S]*?\]',
        new_labels,
        content
    )

    # Update WEIGHTS_PATH
    model_name = f"best_model_{len(diseases)}_diseases.pth"
    new_weights_path = f'WEIGHTS_PATH = Path("/app/app/models/{model_name}")'

    content = re.sub(
        r'WEIGHTS_PATH = Path\("[^"]+"\)',
        new_weights_path,
        content
    )

    # Update classifier output size
    new_classifier = f"_MODEL.classifier = _TORCH.nn.Linear(1024, {len(diseases)})"
    content = re.sub(
        r'_MODEL\.classifier = _TORCH\.nn\.Linear\(1024, \d+\)',
        new_classifier,
        content
    )

    # Write back
    with open(vision_path, 'w') as f:
        f.write(content)

    print(f"✓ Updated {vision_path} with new labels and model path")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Train custom disease classification model")
    parser.add_argument("--data_dir", type=str, required=True,
                        help="Path to dataset directory with subdirs for each disease")
    parser.add_argument("--diseases", type=str, required=True,
                        help="Comma-separated disease names (must match folder names)")
    parser.add_argument("--epochs", type=int, default=50, help="Number of epochs")
    parser.add_argument("--batch_size", type=int, default=32, help="Batch size")
    parser.add_argument("--lr", type=float, default=0.001, help="Learning rate")
    parser.add_argument("--output_dir", type=str, default="app/models", help="Where to save model")

    args = parser.parse_args()

    # Parse diseases
    diseases = [d.strip() for d in args.diseases.split(",")]

    # Train
    model_path, history = train_model(
        data_dir=args.data_dir,
        diseases=diseases,
        epochs=args.epochs,
        batch_size=args.batch_size,
        learning_rate=args.lr,
        output_dir=args.output_dir
    )

    print("\n✓ Model ready to use!")
    print(f"  Restart your backend to load: {model_path}")
