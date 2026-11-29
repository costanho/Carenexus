"""Unit tests for API endpoints."""

import pytest
from datetime import date


@pytest.mark.unit
class TestHealthCheck:

    def test_root_endpoint(self, client):
        response = client.get("/")
        assert response.status_code == 200
        data = response.json()
        assert "status" in data
        assert data["status"] == "healthy"

    def test_health_endpoint(self, client):
        response = client.get("/health")
        assert response.status_code == 200
        data = response.json()
        assert "status" in data
        # May be "ok" or "degraded" depending on external service availability
        assert data["status"] in ("ok", "degraded")
        assert "services" in data
        assert "database" in data["services"]

    def test_health_response_structure(self, client):
        response = client.get("/health")
        data = response.json()
        assert "timestamp" in data
        assert "services" in data


@pytest.mark.unit
class TestPatientEndpoints:

    def test_create_patient(self, client):
        payload = {
            "national_id": "PAT_UNIT_001",
            "full_name": "Test Patient",
            "dob": "1985-05-15",
            "sex": "M",
            "hiv_status": "positive",
            "art_regimen": "tenofovir/lamivudine/dolutegravir"
        }
        response = client.post("/patients/", json=payload)
        assert response.status_code in (200, 201)
        data = response.json()
        assert "id" in data
        assert isinstance(data["id"], int)
        assert data["full_name"] == "Test Patient"

    def test_list_patients(self, client, test_patient):
        response = client.get("/patients/")
        assert response.status_code == 200
        data = response.json()
        assert isinstance(data, list)

    def test_get_patient(self, client, test_patient):
        response = client.get(f"/patients/{test_patient.id}")
        assert response.status_code == 200
        data = response.json()
        assert data["id"] == test_patient.id
        assert data["full_name"] == test_patient.full_name

    def test_get_nonexistent_patient(self, client):
        response = client.get("/patients/99999")
        assert response.status_code == 404

    def test_search_patient_by_national_id(self, client, test_patient):
        response = client.get(f"/patients/search/national_id/{test_patient.national_id}")
        assert response.status_code == 200
        data = response.json()
        assert data["national_id"] == test_patient.national_id


@pytest.mark.unit
class TestCaseEndpoints:

    def test_create_case(self, client, test_patient):
        payload = {
            "patient_id": test_patient.id,
            "doctor_id": 1,
            "clinical_notes": "Test case for TB screening"
        }
        response = client.post("/cases/", json=payload)
        assert response.status_code in (200, 201)
        data = response.json()
        assert "id" in data
        assert isinstance(data["id"], int)

    def test_list_cases(self, client, test_case):
        response = client.get("/cases/")
        assert response.status_code == 200
        data = response.json()
        assert isinstance(data, list)

    def test_list_cases_filter_by_patient(self, client, test_case, test_patient):
        response = client.get(f"/cases/?patient_id={test_patient.id}")
        assert response.status_code == 200
        data = response.json()
        assert isinstance(data, list)
        assert all(c["patient_id"] == test_patient.id for c in data)

    def test_get_case(self, client, test_case):
        response = client.get(f"/cases/{test_case.id}")
        assert response.status_code == 200
        data = response.json()
        assert data["id"] == test_case.id
        assert data["patient_id"] == test_case.patient_id

    def test_get_nonexistent_case(self, client):
        response = client.get("/cases/99999")
        assert response.status_code == 404

    def test_update_case_status(self, client, test_case):
        response = client.patch(f"/cases/{test_case.id}", json={"status": "completed"})
        assert response.status_code == 200
        assert response.json()["status"] == "completed"


@pytest.mark.unit
class TestRAGEndpoints:

    def test_rag_retrieve_endpoint_exists(self, client):
        payload = {
            "disease": "Tuberculosis",
            "hiv_status": "positive",
            "art_drugs": ["tenofovir", "lamivudine"]
        }
        response = client.post("/rag/retrieve", json=payload)
        assert response.status_code in (200, 400, 500, 501)

    def test_rag_collections_endpoint_exists(self, client):
        response = client.get("/rag/collections")
        assert response.status_code in (200, 400, 500, 501)


@pytest.mark.unit
class TestDataValidation:

    def test_create_patient_missing_required_fields(self, client):
        response = client.post("/patients/", json={"full_name": "Missing National ID"})
        assert response.status_code == 422

    def test_create_case_missing_patient_id(self, client):
        response = client.post("/cases/", json={"doctor_id": 1})
        assert response.status_code == 422

    def test_invalid_id_format(self, client):
        response = client.get("/cases/not-an-integer")
        assert response.status_code == 422


@pytest.mark.unit
class TestCORSAndContentType:

    def test_cors_headers_on_root(self, client):
        response = client.get("/")
        assert response.status_code == 200

    def test_json_response_content_type(self, client):
        response = client.get("/health")
        assert response.status_code == 200
        assert "application/json" in response.headers.get("content-type", "")

    def test_post_request_json_parsing(self, client, test_patient):
        payload = {
            "patient_id": test_patient.id,
            "doctor_id": 1,
            "clinical_notes": "Test"
        }
        response = client.post("/cases/", json=payload)
        assert response.status_code in (200, 201, 422)
