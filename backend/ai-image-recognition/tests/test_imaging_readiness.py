"""Release checks which also run when the research-only database package is absent."""

import asyncio
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

from fastapi.testclient import TestClient

from app import main
from app.services import vision


class ImagingReadinessTest(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app)
        self.addCleanup(self.client.close)
        self.key = "readiness-test-only"
        self.headers = {"X-Internal-Key": self.key}
        self.enterContext(patch.dict(os.environ, {"AI_INTERNAL_KEY": self.key}))
        self.enterContext(patch.object(vision, "_MODEL", None))

    def test_readiness_requires_the_internal_key(self):
        for headers in ({}, {"X-Internal-Key": "incorrect"}):
            self.assertEqual(self.client.get("/ready", headers=headers).status_code, 401)
        with patch.dict(os.environ, {"AI_INTERNAL_KEY": ""}):
            self.assertEqual(self.client.get("/ready", headers=self.headers).status_code, 503)

    def test_a_process_without_model_weights_reports_unavailable(self):
        response = self.client.get("/ready", headers=self.headers)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"available": False})
        self.assertEqual(self.client.post("/cases/1/analyse", headers=self.headers).status_code, 503)
        self.assertEqual(self.client.get("/patients/").status_code, 401)

    def test_readiness_requires_both_case_support_and_a_loaded_classifier(self):
        with patch.object(vision, "_MODEL", object()):
            for installed in (False, True):
                with patch.object(main, "HAS_CASE_MODELS", installed):
                    self.assertEqual(self.client.get("/ready", headers=self.headers).json(),
                                     {"available": installed})

    def test_missing_weights_prevent_inference_before_loading_ml_libraries(self):
        with TemporaryDirectory() as tmp, patch.object(vision, "WEIGHTS_PATH", Path(tmp) / "missing"), \
             patch.object(vision, "_load_dependencies") as dependencies:
            with self.assertRaises(FileNotFoundError):
                asyncio.run(vision.predict("never-opened.png"))
            dependencies.assert_not_called()
        self.assertFalse(vision.model_loaded())

    def test_mismatched_labels_and_partial_checkpoints_never_become_ready(self):
        with TemporaryDirectory() as tmp:
            weights = Path(tmp) / "checkpoint"
            weights.touch()
            checkpoint = {"diseases": list(reversed(vision.LABELS)), "model_state_dict": {}}
            torch = Mock()
            torch.load.return_value = checkpoint
            models = Mock()
            with patch.object(vision, "WEIGHTS_PATH", weights), patch.object(vision, "_load_dependencies"), \
                 patch.object(vision, "_TORCH", torch), patch.object(vision, "_MODELS", models):
                with self.assertRaises(ValueError):
                    vision.load_model()
                models.densenet121.assert_not_called()
                self.assertFalse(vision.model_loaded())

                checkpoint["diseases"] = list(vision.LABELS)
                model = models.densenet121.return_value
                model.load_state_dict.side_effect = RuntimeError("Missing classifier weights")
                with self.assertRaises(RuntimeError):
                    vision.load_model()
                model.load_state_dict.assert_called_once_with({}, strict=True)
                torch.load.assert_called_with(weights, map_location="cpu", weights_only=True)
                self.assertFalse(vision.model_loaded())


if __name__ == "__main__":
    unittest.main()
