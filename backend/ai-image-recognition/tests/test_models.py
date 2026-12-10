"""Unit tests for SQLAlchemy ORM models."""

import pytest
from datetime import date

from app.models.models import Patient, Case, XRayImage, Prediction, RAGQuery, LLMReport, AuditLog


@pytest.mark.unit
class TestPatientModel:

    def test_patient_creation(self, db_session):
        patient = Patient(
            national_id="MODEL_TEST_001",
            full_name="John Doe",
            dob=date(1985, 5, 15),
            sex="M",
            hiv_status="negative",
            facility_id="FAC001"
        )
        db_session.add(patient)
        db_session.commit()

        retrieved = db_session.query(Patient).filter(Patient.national_id == "MODEL_TEST_001").first()
        assert retrieved is not None
        assert retrieved.full_name == "John Doe"
        assert retrieved.hiv_status == "negative"
        assert isinstance(retrieved.id, int)

    def test_patient_unique_national_id(self, db_session, test_patient):
        duplicate = Patient(national_id=test_patient.national_id, full_name="Other Name", sex="F")
        db_session.add(duplicate)
        with pytest.raises(Exception):
            db_session.commit()

    def test_patient_hiv_status_default(self, db_session):
        patient = Patient(national_id="MODEL_TEST_002", full_name="Default HIV")
        db_session.add(patient)
        db_session.commit()
        retrieved = db_session.query(Patient).filter(Patient.national_id == "MODEL_TEST_002").first()
        assert retrieved.hiv_status == "unknown"

    def test_patient_cascade_delete_cases(self, db_session, test_patient, test_case):
        case_id = test_case.id
        db_session.delete(test_patient)
        db_session.commit()
        assert db_session.query(Case).filter(Case.id == case_id).first() is None


@pytest.mark.unit
class TestCaseModel:

    def test_case_creation(self, db_session, test_patient):
        case = Case(
            patient_id=test_patient.id,
            doctor_id=1,
            status="pending",
            clinical_notes="Initial screening"
        )
        db_session.add(case)
        db_session.commit()

        retrieved = db_session.query(Case).filter(Case.id == case.id).first()
        assert retrieved.patient_id == test_patient.id
        assert retrieved.status == "pending"
        assert isinstance(retrieved.id, int)

    def test_case_default_status(self, db_session, test_patient):
        case = Case(patient_id=test_patient.id)
        db_session.add(case)
        db_session.commit()
        retrieved = db_session.query(Case).filter(Case.id == case.id).first()
        assert retrieved.status == "pending"

    def test_case_relationship_to_patient(self, db_session, test_case, test_patient):
        assert test_case.patient == test_patient
        assert test_case in test_patient.cases


@pytest.mark.unit
class TestXRayImageModel:

    def test_xray_creation(self, db_session, test_case):
        xray = XRayImage(
            case_id=test_case.id,
            file_path="/data/xrays/test.dcm",
            file_hash="xray_hash_unique_001",
            format="dcm"
        )
        db_session.add(xray)
        db_session.commit()

        retrieved = db_session.query(XRayImage).filter(XRayImage.id == xray.id).first()
        assert retrieved.file_path == "/data/xrays/test.dcm"
        assert retrieved.format == "dcm"
        assert isinstance(retrieved.id, int)

    def test_xray_unique_file_hash(self, db_session, test_case):
        xray1 = XRayImage(case_id=test_case.id, file_path="/data/xrays/a.dcm", file_hash="duplicate_hash_xyz", format="dcm")
        db_session.add(xray1)
        db_session.commit()

        xray2 = XRayImage(case_id=test_case.id, file_path="/data/xrays/b.dcm", file_hash="duplicate_hash_xyz", format="dcm")
        db_session.add(xray2)
        with pytest.raises(Exception):
            db_session.commit()


@pytest.mark.unit
class TestPredictionModel:

    def test_prediction_creation(self, db_session, test_xray_image):
        prediction = Prediction(
            image_id=test_xray_image.id,
            model_name="DenseNet121",
            model_version="cxr_5diseases",
            label="Tuberculosis",
            confidence=0.92,
            top_labels=[{"label": "TB", "score": 0.92}],
            inference_ms=1200
        )
        db_session.add(prediction)
        db_session.commit()

        retrieved = db_session.query(Prediction).filter(Prediction.id == prediction.id).first()
        assert retrieved.label == "Tuberculosis"
        assert retrieved.confidence == 0.92
        assert retrieved.inference_ms == 1200
        assert isinstance(retrieved.id, int)

    def test_prediction_top_labels_stored(self, db_session, test_xray_image):
        labels = [{"label": "TB", "score": 0.85}, {"label": "Normal", "score": 0.10}]
        prediction = Prediction(image_id=test_xray_image.id, model_name="DenseNet121", label="TB", confidence=0.85, top_labels=labels)
        db_session.add(prediction)
        db_session.commit()

        retrieved = db_session.query(Prediction).filter(Prediction.id == prediction.id).first()
        assert len(retrieved.top_labels) == 2
        assert retrieved.top_labels[0]["label"] == "TB"


@pytest.mark.unit
class TestRAGQueryModel:

    def test_rag_query_creation(self, db_session, test_prediction):
        chunks = [{"source": "EDLIZ", "relevance": 0.98, "text": "TB protocol..."}]
        rag_query = RAGQuery(
            prediction_id=test_prediction.id,
            query_text="Tuberculosis treatment",
            retrieved_chunks=chunks,
            collection_used="medical_guidelines",
            latency_ms=450
        )
        db_session.add(rag_query)
        db_session.commit()

        retrieved = db_session.query(RAGQuery).filter(RAGQuery.id == rag_query.id).first()
        assert retrieved.query_text == "Tuberculosis treatment"
        assert retrieved.latency_ms == 450
        assert len(retrieved.retrieved_chunks) == 1


@pytest.mark.unit
class TestLLMReportModel:

    def test_llm_report_creation(self, db_session, test_case, test_rag_query):
        report = LLMReport(
            rag_query_id=test_rag_query.id,
            case_id=test_case.id,
            diagnosis="Pulmonary TB",
            treatment_plan="6-month TB protocol",
            drug_regimen=[{"name": "Rifampicin", "dose": "10mg/kg", "frequency": "daily"}],
            warnings=[{"type": "drug-interaction", "description": "Test warning"}],
            evidence_refs=[{"source": "EDLIZ", "relevance_score": 0.98}],
            model_name="llama3.2:3b"
        )
        db_session.add(report)
        db_session.commit()

        retrieved = db_session.query(LLMReport).filter(LLMReport.id == report.id).first()
        assert retrieved.diagnosis == "Pulmonary TB"
        assert len(retrieved.drug_regimen) == 1
        assert retrieved.model_name == "llama3.2:3b"

    def test_llm_report_doctor_approved_default(self, db_session, test_case, test_rag_query):
        report = LLMReport(rag_query_id=test_rag_query.id, case_id=test_case.id, diagnosis="TB", treatment_plan="Protocol")
        db_session.add(report)
        db_session.commit()
        retrieved = db_session.query(LLMReport).filter(LLMReport.id == report.id).first()
        assert retrieved.doctor_approved is False


@pytest.mark.unit
class TestAuditLogModel:

    def test_audit_log_creation(self, db_session, test_case):
        audit = AuditLog(
            actor_id=1,
            actor_role="doctor",
            action="RUN_ANALYSIS",
            resource_type="case",
            resource_id=test_case.id
        )
        db_session.add(audit)
        db_session.commit()

        retrieved = db_session.query(AuditLog).filter(AuditLog.action == "RUN_ANALYSIS").first()
        assert retrieved.actor_role == "doctor"
        assert retrieved.resource_type == "case"
        assert retrieved.resource_id == test_case.id

    def test_audit_log_ids_auto_increment(self, db_session, test_case):
        a1 = AuditLog(actor_id=1, action="ACT1", resource_type="case", resource_id=test_case.id)
        db_session.add(a1)
        db_session.commit()

        a2 = AuditLog(actor_id=1, action="ACT2", resource_type="case", resource_id=test_case.id)
        db_session.add(a2)
        db_session.commit()

        assert a2.id > a1.id
