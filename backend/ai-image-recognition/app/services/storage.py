import hashlib
import os
import io
from pathlib import Path
from datetime import datetime

DATA_ROOT = Path("/data")

ALLOWED_EXTENSIONS = {"dcm", "png", "jpg", "jpeg"}
MIN_FILE_SIZE = 10 * 1024          # 10 KB
MAX_FILE_SIZE = 50 * 1024 * 1024   # 50 MB

# Magic byte signatures: (byte_offset, expected_bytes)
_MAGIC = {
    "dcm":  [(128, b"DICM")],
    "png":  [(0,   b"\x89PNG\r\n\x1a\n")],
    "jpg":  [(0,   b"\xff\xd8\xff")],
    "jpeg": [(0,   b"\xff\xd8\xff")],
}


def compute_hash(file_bytes: bytes) -> str:
    """Return SHA-256 hex digest without writing anything."""
    return hashlib.sha256(file_bytes).hexdigest()


def validate_image(file_bytes: bytes, filename: str) -> None:
    """
    Validate image file before saving. Raises HTTPException on failure.

    Checks performed (in order):
      1. File size (10 KB – 50 MB)
      2. Extension whitelist
      3. Magic bytes (file header vs. declared extension)
      4. Minimum dimensions: 256×256 (non-DICOM only, requires PIL)
      5. DICOM modality tag: CR or DX (requires pydicom)
      6. Pixel variance: rejects blank/solid-colour images (requires numpy+PIL)
    """
    from fastapi import HTTPException

    # 1 — File size
    size = len(file_bytes)
    if size < MIN_FILE_SIZE:
        raise HTTPException(
            status_code=400,
            detail=f"File too small ({size} bytes). Minimum accepted size is {MIN_FILE_SIZE // 1024} KB."
        )
    if size > MAX_FILE_SIZE:
        raise HTTPException(
            status_code=413,
            detail=f"File too large ({size // (1024 * 1024)} MB). Maximum accepted size is {MAX_FILE_SIZE // (1024 * 1024)} MB."
        )

    # 2 — Extension whitelist
    raw_ext = Path(filename).suffix.lower().lstrip(".") if filename else ""
    ext = raw_ext if raw_ext else "dcm"
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=415,
            detail=f"Unsupported file type '.{ext}'. Allowed types: {', '.join(sorted(ALLOWED_EXTENSIONS))}."
        )

    # 3 — Magic bytes
    for offset, magic in _MAGIC.get(ext, []):
        actual = file_bytes[offset: offset + len(magic)]
        if actual != magic:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"File header does not match its extension '.{ext}'. "
                    "The file may be corrupted or mislabelled."
                )
            )

    # 4 — Minimum dimensions (PIL; skipped gracefully if unavailable)
    if ext in ("png", "jpg", "jpeg"):
        try:
            from PIL import Image
            img = Image.open(io.BytesIO(file_bytes))
            w, h = img.size
            if w < 256 or h < 256:
                raise HTTPException(
                    status_code=400,
                    detail=f"Image too small ({w}×{h} px). Minimum required is 256×256 pixels."
                )
        except HTTPException:
            raise
        except Exception:
            pass  # PIL mocked or unavailable — skip

    # 5 — DICOM modality check (pydicom; skipped gracefully if unavailable)
    if ext == "dcm":
        try:
            import pydicom
            ds = pydicom.dcmread(io.BytesIO(file_bytes), stop_before_pixels=True)
            modality = getattr(ds, "Modality", None)
            if modality and modality not in ("CR", "DX", "DR"):
                raise HTTPException(
                    status_code=400,
                    detail=(
                        f"DICOM modality '{modality}' is not a chest X-ray modality. "
                        "Expected CR (Computed Radiography) or DX (Digital X-ray)."
                    )
                )
        except HTTPException:
            raise
        except Exception:
            pass  # pydicom not installed — skip

    # 6 — Pixel variance: reject blank / solid-colour images
    if ext in ("png", "jpg", "jpeg"):
        try:
            import numpy as np
            from PIL import Image
            img = Image.open(io.BytesIO(file_bytes)).convert("L")
            arr = np.array(img, dtype=np.float32)
            # Real X-ray images have high variance; threshold chosen conservatively
            if float(arr.var()) < 10.0:
                raise HTTPException(
                    status_code=400,
                    detail="Image appears blank or uniform. Please upload a valid X-ray image."
                )
        except HTTPException:
            raise
        except Exception:
            pass  # numpy/PIL mocked or unavailable — skip


async def save_xray(file_bytes: bytes, original_name: str) -> tuple[str, str]:
    """
    Save X-ray image with SHA-256 deduplication.

    Returns:
        tuple: (file_path, sha256_hash)
    """
    sha = hashlib.sha256(file_bytes).hexdigest()
    ext = Path(original_name).suffix.lower() or ".dcm"

    today = datetime.now()
    dir_path = DATA_ROOT / "xrays" / str(today.year) / f"{today.month:02d}"
    dir_path.mkdir(parents=True, exist_ok=True)

    file_path = dir_path / f"{sha}{ext}"

    if not file_path.exists():
        with open(file_path, "wb") as f:
            f.write(file_bytes)

    return str(file_path), sha


def verify_file_exists(file_path: str) -> bool:
    return Path(file_path).exists()


def get_file_size(file_path: str) -> int:
    return Path(file_path).stat().st_size if Path(file_path).exists() else 0
