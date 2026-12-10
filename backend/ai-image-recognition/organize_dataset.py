#!/usr/bin/env python3
"""
Helper script to organize X-ray images into disease folders.

If you have images with names like:
  tb_001.jpg, tb_002.jpg, pneumonia_001.jpg, pneumonia_002.jpg

This script organizes them into the correct folder structure:
  TB/tb_001.jpg, TB/tb_002.jpg, Pneumonia/pneumonia_001.jpg, etc.
"""

import os
import shutil
from pathlib import Path
import argparse
from collections import defaultdict


def organize_by_prefix(source_dir, output_dir, mapping=None):
    """
    Organize images by filename prefix.

    Args:
        source_dir: Directory containing mixed images
        output_dir: Output directory for organized folders
        mapping: Dict of {"prefix": "DiseaseName"} or None for auto-detect
                 e.g., {"tb": "Tuberculosis", "pneu": "Pneumonia"}
    """

    source_dir = Path(source_dir)
    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)

    # Find all image files
    extensions = ('*.jpg', '*.jpeg', '*.png', '*.JPG', '*.PNG')
    image_files = []
    for ext in extensions:
        image_files.extend(source_dir.glob(ext))

    print(f"Found {len(image_files)} images in {source_dir}")

    # Group by prefix
    prefixes = defaultdict(list)
    for img_path in image_files:
        # Get prefix (part before first underscore or digit)
        filename = img_path.stem
        prefix = ''.join(c for c in filename if c.isalpha()).lower()

        if not prefix:
            prefix = "unknown"

        prefixes[prefix].append(img_path)

    print(f"\nDetected prefixes: {list(prefixes.keys())}")

    # Use provided mapping or auto-detect
    if mapping is None:
        mapping = {}
        for prefix in prefixes.keys():
            disease_name = prefix.upper()
            mapping[prefix] = disease_name
            print(f"  {prefix} → {disease_name}")
    else:
        print(f"\nUsing custom mapping:")
        for prefix, disease in mapping.items():
            print(f"  {prefix} → {disease}")

    # Organize files
    moved_count = 0
    for prefix, files in prefixes.items():
        disease_name = mapping.get(prefix, prefix.upper())
        disease_dir = output_dir / disease_name
        disease_dir.mkdir(parents=True, exist_ok=True)

        for img_path in files:
            dest_path = disease_dir / img_path.name
            shutil.copy2(img_path, dest_path)
            moved_count += 1

        print(f"\n{disease_name}/: {len(files)} images")

    print(f"\n✓ Organized {moved_count} images in {output_dir}")
    print("\nOrganization complete! Your dataset structure:")
    for disease_dir in sorted(output_dir.iterdir()):
        if disease_dir.is_dir():
            count = len(list(disease_dir.glob("*")))
            print(f"  {disease_dir.name}/: {count} images")


def organize_by_csv(source_dir, output_dir, csv_file):
    """
    Organize images using a CSV mapping file.

    CSV format:
        filename,disease
        image_001.jpg,Tuberculosis
        image_002.jpg,Pneumonia
        image_003.jpg,Tuberculosis
    """
    import csv

    source_dir = Path(source_dir)
    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)

    # Read CSV
    mapping = {}
    with open(csv_file, 'r') as f:
        reader = csv.DictReader(f)
        for row in reader:
            mapping[row['filename']] = row['disease']

    print(f"Loaded {len(mapping)} mappings from {csv_file}")

    # Organize
    moved_count = 0
    diseases = set()

    for filename, disease in mapping.items():
        src = source_dir / filename
        if not src.exists():
            print(f"Warning: {filename} not found")
            continue

        dest_dir = output_dir / disease
        dest_dir.mkdir(parents=True, exist_ok=True)
        dest = dest_dir / filename

        shutil.copy2(src, dest)
        moved_count += 1
        diseases.add(disease)

    print(f"\n✓ Organized {moved_count} images into {len(diseases)} diseases")
    for disease in sorted(diseases):
        count = len(list((output_dir / disease).glob("*")))
        print(f"  {disease}/: {count} images")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Organize X-ray images into disease folders")
    parser.add_argument("--source_dir", type=str, required=True, help="Source directory with images")
    parser.add_argument("--output_dir", type=str, required=True, help="Output directory for organized structure")
    parser.add_argument("--csv", type=str, default=None, help="CSV file with filename,disease mapping")
    parser.add_argument("--mapping", type=str, default=None,
                        help='Disease mapping as JSON, e.g., \'{"tb": "Tuberculosis", "pneu": "Pneumonia"}\'')

    args = parser.parse_args()

    mapping = None
    if args.mapping:
        import json
        mapping = json.loads(args.mapping)

    if args.csv:
        organize_by_csv(args.source_dir, args.output_dir, args.csv)
    else:
        organize_by_prefix(args.source_dir, args.output_dir, mapping)
