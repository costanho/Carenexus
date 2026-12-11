"""
Pytest configuration and fixtures for Carenexus AI Backend tests.
"""

import os
import sys
from unittest.mock import MagicMock, AsyncMock, patch

# ── Mock heavy ML/DB dependencies before any app import ──────────────────────
# This lets unit tests run without torch, chromadb, or cv2 installed.

_chroma_mock = MagicMock()
_chroma_mock.Client.return_value = MagicMock()
sys.modules.setdefault("chromadb", _chroma_mock)
sys.modules.setdefault("chromadb.config", MagicMock())

_torch = MagicMock()
sys.modules.setdefault("torch", _torch)
sys.modules.setdefault("torch.nn", MagicMock())
sys.modules.setdefault("torchvision", MagicMock())
sys.modules.setdefault("torchvision.models", MagicMock())
sys.modules.setdefault("torchvision.transforms", MagicMock())
sys.modules.setdefault("cv2", MagicMock())
sys.modules.setdefault("sentence_transformers", MagicMock())
sys.modules.setdefault("PIL", MagicMock())
sys.modules.setdefault("PIL.Image", MagicMock())
sys.modules.setdefault("numpy", MagicMock())

# ─────────────────────────────────────────────────────────────────────────────

import pytest
from datetime import date
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.dialects.sqlite.base import SQLiteTypeCompiler
from fastapi.testclient import TestClient

# SQLite doesn't know PostgreSQL-specific types — map them to VARCHAR
SQLiteTypeCompiler.visit_INET = lambda self, type_, **kw: "VARCHAR"
SQLiteTypeCompiler.visit_JSONB = lambda self, type_, **kw: "TEXT"

from app.main import app
from app.core.database import Base, get_db
from app.models.models import Patient, Case, XRayImage, Prediction, RAGQuery, LLMReport, AuditLog


# ── Database setup ────────────────────────────────────────────────────────────

@pytest.fixture(scope="session")
def db_engine():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        echo=False
    )
    # Enable JSON support for SQLite (for JSONB columns)
    @event.listens_for(engine, "connect")
    def set_sqlite_pragma(dbapi_conn, conn_record):
        cursor = dbapi_conn.cursor()
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.close()

    Base.metadata.create_all(bind=engine)
    return engine


@pytest.fixture(scope="function")
def db_session(db_engine):
    connection = db_engine.connect()
    transaction = connection.begin()
    session = sessionmaker(autocommit=False, autoflush=False, bind=connection)()
    yield session
    session.close()
    transaction.rollback()
    connection.close()


@pytest.fixture
def override_get_db(db_session):
    def _get_db():
        return db_session
    return _get_db


@pytest.fixture
def client(override_get_db, monkeypatch):
    from app.main import require_ready
    monkeypatch.setenv("AI_INTERNAL_KEY", "internal-key-for-tests")
    app.dependency_overrides[require_ready] = lambda: None
    app.dependency_overrides[get_db] = override_get_db
    yield TestClient(app, headers={"X-Internal-Key": "internal-key-for-tests"})
    app.dependency_overrides.clear()


# ── Test data factories ───────────────────────────────────────────────────────

@pytest.fixture
def test_patient(db_session):
    patient = Patient(
        national_id="TEST001",
        full_name="Test Patient",
        dob=date(1980, 1, 1),
        sex="M",
        hiv_status="positive",
        art_regimen="tenofovir/lamivudine/dolutegravir",
        facility_id="FAC001"
    )
    db_session.add(patient)
    db_session.commit()
    db_session.refresh(patient)
    return patient


@pytest.fixture
def test_case(db_session, test_patient):
    case = Case(
        patient_id=test_patient.id,
        doctor_id=1,
        status="pending",
        clinical_notes="Test case for TB screening"
    )
    db_session.add(case)
    db_session.commit()
    db_session.refresh(case)
    return case


@pytest.fixture
def test_xray_image(db_session, test_case):
    xray = XRayImage(
        case_id=test_case.id,
        file_path="/tmp/test_xray.dcm",
        file_hash="abc123def456",
        format="dcm"
    )
    db_session.add(xray)
    db_session.commit()
    db_session.refresh(xray)
    return xray


@pytest.fixture
def test_prediction(db_session, test_xray_image):
    prediction = Prediction(
        image_id=test_xray_image.id,
        model_name="DenseNet121",
        model_version="cxr_5diseases",
        label="Tuberculosis",
        confidence=0.92,
        top_labels=[
            {"label": "Tuberculosis", "score": 0.92},
            {"label": "Pneumonia", "score": 0.05},
        ],
        inference_ms=1200
    )
    db_session.add(prediction)
    db_session.commit()
    db_session.refresh(prediction)
    return prediction


@pytest.fixture
def test_rag_query(db_session, test_prediction):
    rag_query = RAGQuery(
        prediction_id=test_prediction.id,
        query_text="Tuberculosis treatment protocol Zimbabwe EDLIZ guidelines",
        retrieved_chunks=[{"source": "EDLIZ 2023", "relevance_score": 0.98, "text": "TB protocol..."}],
        collection_used="medical_guidelines,edliz_protocols",
        latency_ms=450
    )
    db_session.add(rag_query)
    db_session.commit()
    db_session.refresh(rag_query)
    return rag_query


@pytest.fixture
def test_llm_report(db_session, test_case, test_rag_query):
    llm_report = LLMReport(
        rag_query_id=test_rag_query.id,
        case_id=test_case.id,
        diagnosis="Pulmonary Tuberculosis with HIV co-infection",
        treatment_plan="RHZE intensive phase (2 months) followed by RH continuation phase (4 months)",
        drug_regimen=[{"name": "Rifampicin", "dose": "10mg/kg", "duration": "6 months", "frequency": "daily"}],
        warnings=[{"type": "drug-drug-interaction", "description": "Rifampicin induces CYP3A4"}],
        evidence_refs=[{"source": "EDLIZ 2023", "relevance_score": 0.98}],
        model_name="llama3.2:3b"
    )
    db_session.add(llm_report)
    db_session.commit()
    db_session.refresh(llm_report)
    return llm_report


# ── Mock services ─────────────────────────────────────────────────────────────

@pytest.fixture
def mock_vision_service():
    async def mock_predict(file_path):
        return {
            "label": "Tuberculosis",
            "confidence": 0.92,
            "top_labels": [
                {"label": "Tuberculosis", "score": 0.92},
                {"label": "Pneumonia", "score": 0.05},
            ],
            "gradcam_path": "/data/gradcam/test.png"
        }
    return mock_predict


@pytest.fixture
def mock_rag_service():
    def mock_retrieve(label, hiv, art_drugs):
        return [
            {"source": "EDLIZ 2023", "relevance_score": 0.98, "collection": "medical_guidelines", "text": "TB treatment protocol..."},
            {"source": "WHO Guidelines", "relevance_score": 0.92, "collection": "who_guidelines", "text": "Standard TB treatment..."},
        ]
    return mock_retrieve


@pytest.fixture
def mock_llm_service():
    async def mock_generate(prediction, chunks, patient):
        class MockReport:
            diagnosis = "Pulmonary Tuberculosis with HIV co-infection"
            treatment_plan = "RHZE intensive phase (2 months) followed by RH continuation phase (4 months)"
            drug_regimen = [{"name": "Rifampicin", "dose": "10mg/kg", "duration": "6 months", "frequency": "daily"}]
            warnings = [{"type": "drug-drug-interaction", "description": "Rifampicin induces CYP3A4"}]
            evidence_refs = [{"source": "EDLIZ 2023", "relevance_score": 0.98}]
        return MockReport()
    return mock_generate


@pytest.fixture
def mock_storage_service():
    async def mock_save_xray(file_bytes, filename):
        import hashlib
        file_hash = hashlib.sha256(file_bytes).hexdigest()
        return f"/data/xrays/{file_hash}.dcm", file_hash
    return mock_save_xray


@pytest.fixture
def mock_services(mock_vision_service, mock_rag_service, mock_llm_service, mock_storage_service):
    with patch("app.api.analysis.predict_image", mock_vision_service), \
         patch("app.api.analysis.retrieve_guidelines", mock_rag_service), \
         patch("app.api.analysis.generate_report", mock_llm_service), \
         patch("app.api.analysis.save_xray", mock_storage_service):
        yield


# ── Utility fixtures ──────────────────────────────────────────────────────────

@pytest.fixture
def sample_xray_file():
    import tempfile
    with tempfile.NamedTemporaryFile(suffix=".dcm", delete=False) as f:
        # DICOM standard: 128-byte preamble, then "DICM" magic at offset 128
        f.write(b"\x00" * 128)          # preamble
        f.write(b"DICM")                 # magic marker at byte 128
        f.write(b"\x00" * (10 * 1024))  # pad to exceed the 10 KB minimum
        return f.name


@pytest.fixture
def audit_log_helper(db_session):
    def create_audit_log(actor_id, action, resource_type, resource_id):
        log = AuditLog(
            actor_id=actor_id,
            actor_role="doctor",
            action=action,
            resource_type=resource_type,
            resource_id=resource_id
        )
        db_session.add(log)
        db_session.commit()
        return log
    return create_audit_log


# ── Pytest markers ────────────────────────────────────────────────────────────

def pytest_configure(config):
    config.addinivalue_line("markers", "unit: fast tests, no external dependencies")
    config.addinivalue_line("markers", "integration: tests requiring live services")
    config.addinivalue_line("markers", "e2e: full end-to-end tests")
    config.addinivalue_line("markers", "requires_db: tests requiring a real database")
    config.addinivalue_line("markers", "requires_llm: tests requiring LLM service")


@pytest.fixture(autouse=True)
def reset_modules():
    yield
    import sys
    for module in [m for m in sys.modules if m.startswith("app.services")]:
        mod = sys.modules.get(module)
        if mod and hasattr(mod, "_model"):
            mod._model = None
        if mod and hasattr(mod, "_embedder"):
            mod._embedder = None
