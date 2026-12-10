import os
import asyncio
import concurrent.futures
from pathlib import Path
from datetime import datetime
from threading import Lock

# Enable headless rendering for OpenCV
os.environ['MPLBACKEND'] = 'Agg'

# Constants (always available — no heavy imports needed)
LABELS = [
    "No Finding", "Pneumonia", "Infiltration", "Effusion", "Tuberculosis"
]

WEIGHTS_PATH = Path(os.getenv("VISION_WEIGHTS_PATH", "/app/app/models/best_model_5_diseases.pth"))
GRADCAM_DIR = Path("/data/gradcam")

# Module-level lazy globals (populated by _load_dependencies)
_MODEL = None
_MODEL_LOCK = Lock()
_TRANSFORM = None
_TORCH = None
_MODELS = None
_IMAGE = None
_CV2 = None
_NP = None

# Thread pool for inference — PyTorch releases the GIL during C++ ops so
# thread-based execution is safe and avoids fork-after-BLAS-threads deadlocks
# that occur with ProcessPoolExecutor on Linux.
_EXECUTOR: concurrent.futures.ThreadPoolExecutor | None = None


def _load_dependencies():
    """Lazy-load heavy ML dependencies on first use."""
    global _TORCH, _MODELS, _TRANSFORM, _IMAGE, _CV2, _NP

    if _TORCH is None:
        import torch
        import torch.nn as nn
        from torchvision import models, transforms
        from PIL import Image
        import cv2
        import numpy as np

        _TORCH = torch
        _TORCH.nn = nn
        _MODELS = models
        _TRANSFORM = transforms.Compose([
            transforms.Resize((224, 224)),
            transforms.ToTensor(),
            transforms.Normalize(
                mean=[0.485, 0.456, 0.406],
                std=[0.229, 0.224, 0.225]
            )
        ])
        _IMAGE = Image
        _CV2 = cv2
        _NP = np


def model_loaded() -> bool:
    return _MODEL is not None


def load_model():
    """Publish the classifier only after its complete trained checkpoint has loaded."""
    global _MODEL

    with _MODEL_LOCK:
        if _MODEL is not None:
            return _MODEL
        if not WEIGHTS_PATH.is_file():
            raise FileNotFoundError("Trained vision model weights are unavailable")

        _load_dependencies()
        checkpoint = _TORCH.load(WEIGHTS_PATH, map_location="cpu", weights_only=True)
        # train_model.py stores the training label order alongside the state dict.
        if not isinstance(checkpoint, dict) or checkpoint.get("diseases") != LABELS:
            raise ValueError("Vision checkpoint label order does not match this classifier")
        state = checkpoint["model_state_dict"]
        model = _MODELS.densenet121(weights=None)
        model.classifier = _TORCH.nn.Linear(model.classifier.in_features, len(LABELS))
        model.load_state_dict({k.removeprefix("module."): v for k, v in state.items()}, strict=True)
        model.eval()
        _MODEL = model
        return _MODEL


def preprocess(image_path: str):
    """Load and preprocess an image to a model-ready tensor."""
    _load_dependencies()
    if isinstance(image_path, str):
        img = _IMAGE.open(image_path).convert("RGB")
    else:
        img = image_path
    return _TRANSFORM(img).unsqueeze(0)


def generate_gradcam(image_path: str, class_idx: int):
    """
    Generate Grad-CAM heatmap overlay for the given class.

    Returns the saved heatmap path, or None if generation fails
    (e.g. OpenCV graphics libraries unavailable in headless environments).
    """
    try:
        _load_dependencies()
        model = load_model()

        if isinstance(image_path, str):
            img = _IMAGE.open(image_path).convert("RGB")
            img_cv = _CV2.imread(image_path)
        else:
            img = image_path
            img_cv = _CV2.cvtColor(_NP.array(img), _CV2.COLOR_RGB2BGR)

        img_tensor = preprocess(image_path).requires_grad_(True)

        with _TORCH.enable_grad():
            output = model(img_tensor)
            output[0, class_idx].backward()

        gradients = img_tensor.grad.data.abs().mean(dim=1)[0]
        gradcam_np = gradients.cpu().numpy()
        gradcam_np = _CV2.resize(gradcam_np, (img_cv.shape[1], img_cv.shape[0]))
        gradcam_np = (gradcam_np - gradcam_np.min()) / (gradcam_np.max() - gradcam_np.min() + 1e-8)

        heatmap = _CV2.applyColorMap((gradcam_np * 255).astype(_NP.uint8), _CV2.COLORMAP_JET)
        result = _CV2.addWeighted(img_cv, 0.6, heatmap, 0.4, 0)

        GRADCAM_DIR.mkdir(parents=True, exist_ok=True)
        ts = datetime.now()
        rel = f"{ts.year}/{ts.month:02d}/{int(ts.timestamp() * 1000)}.jpg"
        out_path = GRADCAM_DIR / rel
        out_path.parent.mkdir(parents=True, exist_ok=True)
        _CV2.imwrite(str(out_path), result)
        return str(out_path)

    except Exception as e:
        print(f"[vision] Grad-CAM unavailable: {e}")
        return None   # Callers must handle None gracefully


def _sync_predict(image_path: str) -> dict:
    """
    Synchronous inference worker — runs inside a subprocess so a PyTorch
    segfault or OOM cannot kill the main uvicorn process.

    Must be a module-level function (picklable by ProcessPoolExecutor).
    """
    model = load_model()

    img_tensor = preprocess(image_path)

    with _TORCH.no_grad():
        output = model(img_tensor)
        probs = _TORCH.softmax(output, dim=1)[0]

    scores = sorted(zip(LABELS, probs.tolist()), key=lambda x: -x[1])
    top_label = scores[0][0]
    top_confidence = scores[0][1]
    top_5 = [{"label": lbl, "score": round(sc, 4)} for lbl, sc in scores[:5]]

    class_idx = LABELS.index(top_label)
    gradcam_path = generate_gradcam(image_path, class_idx)

    return {
        "label": top_label,
        "confidence": round(top_confidence, 4),
        "top_labels": top_5,
        "gradcam_path": gradcam_path,  # May be None
    }


def _get_executor() -> concurrent.futures.ThreadPoolExecutor:
    global _EXECUTOR
    if _EXECUTOR is None:
        _EXECUTOR = concurrent.futures.ThreadPoolExecutor(max_workers=2)
    return _EXECUTOR


async def predict(image_path: str) -> dict:
    """
    Run DenseNet121 inference in a thread pool.

    PyTorch releases the GIL during C++ matrix operations so the asyncio event
    loop remains free to handle other requests while inference runs.
    """
    loop = asyncio.get_event_loop()
    executor = _get_executor()
    return await loop.run_in_executor(executor, _sync_predict, image_path)
