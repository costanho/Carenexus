"""End-to-end tests for the unified analysis endpoint."""

import pytest
from io import BytesIO
from unittest.mock import patch, MagicMock, AsyncMock


@pytest.mark.e2e
@pytest.mark.requires_db
class TestAnalysisEndpoint:

    def test_analyse_case_success_with_mocks(self, client, test_case, sample_xray_file):
        """Full pipeline with all services mocked."""
        with patch("app.api.analysis.predict_image") as mock_predict, \
             patch("app.api.analysis.retrieve_guidelines") as mock_retrieve, \
             patch("app.api.analysis.generate_report") as mock_generate, \
             patch("app.api.analysis.save_xray") as mock_save:

            mock_predict.return_value = {
                "label": "Tuberculosis",
                "confidence": 0.92,
                "top_labels": [{"label": "Tuberculosis", "score": 0.92}],
                "gradcam_path": "/data/gradcam/test.png"
            }
            mock_retrieve.return_value = [{"source": "EDLIZ 2023", "relevance_score": 0.98, "text": "TB protocol..."}]

            class MockReport:
                diagnosis = "Pulmonary Tuberculosis"
                treatment_plan = "RHZE protocol"
                drug_regimen = []
                warnings = []
                evidence_refs = []

            mock_generate.return_value = MockReport()
            mock_save.return_value = ("/data/xrays/test.dcm", "hash123")

            with open(sample_xray_file, "rb") as f:
                xray_data = f.read()

            response = client.post(
                f"/cases/{test_case.id}/analyse",
                files={"file": ("test.dcm", BytesIO(xray_data), "application/octet-stream")}
            )

            assert response.status_code == 200
            result = response.json()
            assert result["prediction"]["label"] == "Tuberculosis"
            assert result["prediction"]["confidence"] == 0.92
            assert result["report"]["diagnosis"] == "Pulmonary Tuberculosis"

    def test_analyse_case_not_found(self, client):
        """Non-existent case returns 404."""
        response = client.post(
            "/cases/99999/analyse",
            files={"file": ("test.dcm", BytesIO(b"data"), "application/octet-stream")}
        )
        assert response.status_code == 404

    def test_analyse_case_empty_file(self, client, test_case):
        """Empty file returns an error."""
        response = client.post(
            f"/cases/{test_case.id}/analyse",
            files={"file": ("test.dcm", BytesIO(b""), "application/octet-stream")}
        )
        # analysis.py wraps ValueError("File is empty") → 500 "Failed to save X-ray: File is empty"
        assert response.status_code in (400, 500)

    def test_analyse_case_missing_file(self, client, test_case):
        """Missing file field returns 422."""
        response = client.post(f"/cases/{test_case.id}/analyse")
        assert response.status_code == 422

    def test_analyse_response_structure(self, client, test_case, sample_xray_file):
        """Response always contains prediction, report, metadata keys."""
        with patch("app.api.analysis.predict_image") as mock_predict, \
             patch("app.api.analysis.retrieve_guidelines") as mock_retrieve, \
             patch("app.api.analysis.generate_report") as mock_generate, \
             patch("app.api.analysis.save_xray") as mock_save:

            mock_predict.return_value = {"label": "Normal", "confidence": 0.85, "top_labels": [], "gradcam_path": None}
            mock_retrieve.return_value = []

            class MinimalReport:
                diagnosis = "Normal chest"
                treatment_plan = "None"
                drug_regimen = []
                warnings = []
                evidence_refs = []

            mock_generate.return_value = MinimalReport()
            mock_save.return_value = ("/data/xrays/test.dcm", "hashxyz")

            with open(sample_xray_file, "rb") as f:
                xray_data = f.read()

            response = client.post(
                f"/cases/{test_case.id}/analyse",
                files={"file": ("test.dcm", BytesIO(xray_data))}
            )

            assert response.status_code == 200
            result = response.json()
            assert "prediction" in result
            assert "report" in result
            assert "metadata" in result
            assert "label" in result["prediction"]
            assert "confidence" in result["prediction"]
            assert "diagnosis" in result["report"]
            assert "treatment_plan" in result["report"]


@pytest.mark.unit
class TestAnalysisErrorHandling:

    def test_vision_failure_returns_500(self, client, test_case, sample_xray_file):
        """Vision is a required component — failure → 500."""
        with patch("app.api.analysis.predict_image") as mock_predict, \
             patch("app.api.analysis.save_xray") as mock_save:

            mock_save.return_value = ("/data/xrays/test.dcm", "hash")
            mock_predict.side_effect = Exception("Vision service error")

            with open(sample_xray_file, "rb") as f:
                xray_data = f.read()

            response = client.post(
                f"/cases/{test_case.id}/analyse",
                files={"file": ("test.dcm", BytesIO(xray_data))}
            )
            assert response.status_code == 500

    def test_rag_failure_uses_fallback(self, client, test_case, sample_xray_file):
        """RAG is optional — failure uses fallback, still returns 200."""
        with patch("app.api.analysis.predict_image") as mock_predict, \
             patch("app.api.analysis.retrieve_guidelines") as mock_retrieve, \
             patch("app.api.analysis.generate_report") as mock_generate, \
             patch("app.api.analysis.save_xray") as mock_save:

            mock_save.return_value = ("/data/xrays/test.dcm", "hash")
            mock_predict.return_value = {"label": "TB", "confidence": 0.9, "top_labels": [], "gradcam_path": None}
            mock_retrieve.side_effect = Exception("RAG service error")

            class FallbackReport:
                diagnosis = "Fallback diagnosis"
                treatment_plan = "Refer to specialist"
                drug_regimen = []
                warnings = []
                evidence_refs = []

            mock_generate.return_value = FallbackReport()

            with open(sample_xray_file, "rb") as f:
                xray_data = f.read()

            response = client.post(
                f"/cases/{test_case.id}/analyse",
                files={"file": ("test.dcm", BytesIO(xray_data))}
            )
            # RAG failure is optional — returns 200 with fallback
            assert response.status_code == 200

    def test_llm_failure_uses_fallback(self, client, test_case, sample_xray_file):
        """LLM is optional — failure uses fallback, still returns 200."""
        with patch("app.api.analysis.predict_image") as mock_predict, \
             patch("app.api.analysis.retrieve_guidelines") as mock_retrieve, \
             patch("app.api.analysis.generate_report") as mock_generate, \
             patch("app.api.analysis.save_xray") as mock_save:

            mock_save.return_value = ("/data/xrays/test.dcm", "hash")
            mock_predict.return_value = {"label": "TB", "confidence": 0.9, "top_labels": [], "gradcam_path": None}
            mock_retrieve.return_value = []
            mock_generate.side_effect = Exception("LLM service error")

            with open(sample_xray_file, "rb") as f:
                xray_data = f.read()

            response = client.post(
                f"/cases/{test_case.id}/analyse",
                files={"file": ("test.dcm", BytesIO(xray_data))}
            )
            # LLM failure is optional — returns 200 with fallback
            assert response.status_code == 200
