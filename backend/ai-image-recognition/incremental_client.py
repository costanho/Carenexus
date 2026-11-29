#!/usr/bin/env python3
"""
Python client for Incremental Learning API

Usage:
    python incremental_client.py --action initialize --diseases "TB,Pneumonia,Normal"
    python incremental_client.py --action add --disease "COVID-19" --images_dir ./covid_images
    python incremental_client.py --action info
    python incremental_client.py --action rollback --version "densenet_v1_diseases.pth"
"""

import argparse
import requests
import json
from pathlib import Path
import time
import sys
from typing import List, Optional


class IncrementalLearningClient:
    """Client for Incremental Learning API"""

    def __init__(self, api_url: str = "http://localhost:8000"):
        self.api_url = api_url

    def initialize(self, diseases: List[str]) -> dict:
        """Initialize model with initial diseases"""
        url = f"{self.api_url}/model/initialize"
        response = requests.post(url, json={"diseases": diseases})
        return self._handle_response(response)

    def add_disease(
        self,
        disease_name: str,
        images_dir: str,
        epochs: int = 20,
        batch_size: int = 32,
        wait: bool = True,
        check_interval: int = 10
    ) -> dict:
        """
        Add new disease to model

        Args:
            disease_name: Name of new disease
            images_dir: Directory containing image files
            epochs: Training epochs
            batch_size: Batch size
            wait: Wait for training to complete
            check_interval: Seconds between status checks
        """
        url = f"{self.api_url}/model/add-disease"

        # Load images
        images_path = Path(images_dir)
        if not images_path.exists():
            raise FileNotFoundError(f"Images directory not found: {images_dir}")

        image_files = list(images_path.glob("*.jpg")) + list(images_path.glob("*.png"))
        if not image_files:
            raise ValueError(f"No images found in {images_dir}")

        print(f"Found {len(image_files)} images")

        # Prepare files
        files = []
        for img_path in image_files:
            with open(img_path, 'rb') as f:
                files.append(('images', (img_path.name, f.read())))

        data = {
            'disease_name': disease_name,
            'epochs': epochs,
            'batch_size': batch_size
        }

        print(f"Uploading {len(image_files)} images...")
        response = requests.post(url, files=files, data=data)
        result = self._handle_response(response)

        if wait:
            print("Waiting for training to complete...")
            self._wait_for_training(disease_name)

        return result

    def add_disease_from_zip(
        self,
        disease_name: str,
        zip_path: str,
        epochs: int = 20,
        batch_size: int = 32,
        wait: bool = True,
        check_interval: int = 10
    ) -> dict:
        """Add disease from ZIP file"""
        url = f"{self.api_url}/model/add-disease-zip"

        zip_file = Path(zip_path)
        if not zip_file.exists():
            raise FileNotFoundError(f"ZIP file not found: {zip_path}")

        print(f"Uploading {zip_path}...")
        with open(zip_file, 'rb') as f:
            files = {'zip_file': f}
            data = {
                'disease_name': disease_name,
                'epochs': epochs,
                'batch_size': batch_size
            }
            response = requests.post(url, files=files, data=data)

        result = self._handle_response(response)

        if wait:
            print("Waiting for training to complete...")
            self._wait_for_training(disease_name)

        return result

    def get_info(self) -> dict:
        """Get current model info"""
        url = f"{self.api_url}/model/info"
        response = requests.get(url)
        return self._handle_response(response)

    def list_diseases(self) -> List[str]:
        """Get list of diseases in current model"""
        url = f"{self.api_url}/model/diseases"
        response = requests.get(url)
        result = self._handle_response(response)
        return result.get('diseases', [])

    def list_versions(self) -> dict:
        """Get all model versions"""
        url = f"{self.api_url}/model/versions"
        response = requests.get(url)
        return self._handle_response(response)

    def rollback(self, version_name: str) -> dict:
        """Rollback to previous model version"""
        url = f"{self.api_url}/model/rollback/{version_name}"
        response = requests.post(url)
        return self._handle_response(response)

    def _wait_for_training(self, disease_name: str, check_interval: int = 10, max_wait: int = 3600):
        """Wait for disease training to complete"""
        start_time = time.time()

        while True:
            try:
                info = self.get_info()
                diseases = info.get('diseases', [])

                if disease_name in diseases:
                    print(f"✓ Training complete! {disease_name} added to model")
                    print(f"  Current diseases: {diseases}")
                    return

                elapsed = time.time() - start_time
                if elapsed > max_wait:
                    print(f"✗ Training timeout after {elapsed/60:.1f} minutes")
                    return

                print(f"  Status: Training in progress ({elapsed/60:.1f} min)...")
                time.sleep(check_interval)

            except Exception as e:
                print(f"  Status check failed: {e}")
                time.sleep(check_interval)

    def _handle_response(self, response: requests.Response) -> dict:
        """Handle API response"""
        try:
            data = response.json()
            if response.status_code >= 400:
                print(f"Error: {data.get('detail', 'Unknown error')}")
                sys.exit(1)
            return data
        except json.JSONDecodeError:
            print(f"Error: Invalid response from server")
            sys.exit(1)


def main():
    parser = argparse.ArgumentParser(description="Incremental Learning Client")

    subparsers = parser.add_subparsers(dest='action', help='Action to perform')

    # Initialize command
    init_parser = subparsers.add_parser('initialize', help='Initialize model')
    init_parser.add_argument('--diseases', type=str, required=True,
                            help='Comma-separated disease names (e.g., "TB,Pneumonia,Normal")')
    init_parser.add_argument('--api_url', type=str, default='http://localhost:8000')

    # Add disease command
    add_parser = subparsers.add_parser('add', help='Add new disease')
    add_parser.add_argument('--disease', type=str, required=True, help='Disease name')
    add_parser.add_argument('--images_dir', type=str, required=True, help='Directory with images')
    add_parser.add_argument('--epochs', type=int, default=20, help='Training epochs')
    add_parser.add_argument('--batch_size', type=int, default=32, help='Batch size')
    add_parser.add_argument('--no_wait', action='store_true', help='Don\'t wait for training')
    add_parser.add_argument('--api_url', type=str, default='http://localhost:8000')

    # Add from ZIP command
    zip_parser = subparsers.add_parser('add_zip', help='Add disease from ZIP')
    zip_parser.add_argument('--disease', type=str, required=True, help='Disease name')
    zip_parser.add_argument('--zip_path', type=str, required=True, help='Path to ZIP file')
    zip_parser.add_argument('--epochs', type=int, default=20, help='Training epochs')
    zip_parser.add_argument('--batch_size', type=int, default=32, help='Batch size')
    zip_parser.add_argument('--no_wait', action='store_true', help='Don\'t wait for training')
    zip_parser.add_argument('--api_url', type=str, default='http://localhost:8000')

    # Info command
    info_parser = subparsers.add_parser('info', help='Get model info')
    info_parser.add_argument('--api_url', type=str, default='http://localhost:8000')

    # List diseases command
    list_parser = subparsers.add_parser('list', help='List diseases')
    list_parser.add_argument('--api_url', type=str, default='http://localhost:8000')

    # Versions command
    versions_parser = subparsers.add_parser('versions', help='List model versions')
    versions_parser.add_argument('--api_url', type=str, default='http://localhost:8000')

    # Rollback command
    rollback_parser = subparsers.add_parser('rollback', help='Rollback to version')
    rollback_parser.add_argument('--version', type=str, required=True, help='Version name')
    rollback_parser.add_argument('--api_url', type=str, default='http://localhost:8000')

    args = parser.parse_args()

    if not args.action:
        parser.print_help()
        return

    client = IncrementalLearningClient(args.api_url)

    try:
        if args.action == 'initialize':
            diseases = [d.strip() for d in args.diseases.split(',')]
            print(f"Initializing with diseases: {diseases}")
            result = client.initialize(diseases)
            print(json.dumps(result, indent=2))

        elif args.action == 'add':
            print(f"Adding disease: {args.disease}")
            result = client.add_disease(
                args.disease,
                args.images_dir,
                epochs=args.epochs,
                batch_size=args.batch_size,
                wait=not args.no_wait
            )
            print(json.dumps(result, indent=2))

        elif args.action == 'add_zip':
            print(f"Adding disease from ZIP: {args.disease}")
            result = client.add_disease_from_zip(
                args.disease,
                args.zip_path,
                epochs=args.epochs,
                batch_size=args.batch_size,
                wait=not args.no_wait
            )
            print(json.dumps(result, indent=2))

        elif args.action == 'info':
            result = client.get_info()
            print(json.dumps(result, indent=2))

        elif args.action == 'list':
            diseases = client.list_diseases()
            print(f"Current diseases ({len(diseases)}):")
            for d in diseases:
                print(f"  - {d}")

        elif args.action == 'versions':
            result = client.list_versions()
            print(f"\nModel Versions ({result['total_versions']}):")
            print(f"Current: {result['current_model']}")
            print(f"\nAll versions:")
            for version, info in result['versions'].items():
                print(f"\n  {version}")
                print(f"    Diseases: {', '.join(info['diseases'])}")
                print(f"    Created: {info['created_at']}")
                if 'added_disease' in info:
                    print(f"    Added: {info['added_disease']}")

        elif args.action == 'rollback':
            print(f"Rolling back to {args.version}...")
            result = client.rollback(args.version)
            print(json.dumps(result, indent=2))

    except Exception as e:
        print(f"Error: {e}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
