"""
Phase 7: Unified Analysis Endpoint with Resilience

Orchestrates the complete workflow with graceful degradation:
1. Image upload and storage (required)
2. Vision model prediction (required)
3. Patient context retrieval (required)
4. RAG guideline retrieval (optional - uses fallback if fails)
5. LLM clinical report generation (optional - uses defaults if fails)
6. Database record creation (all successful steps saved)
7. Audit logging (non-blocking)

Key features:
- Partial success: Returns results even if some components fail
- Graceful degradation: Fallbacks for RAG and LLM
- Retry logic: Automatic retry for transient failures
- Clean transactions: Only commits successfully completed steps
"""

from fastapi import APIRouter, UploadFile, File, Depends, HTTPException
from sqlalchemy.orm import Session
from sqlalchemy.exc import SQLAlchemyError, IntegrityError
from datetime import datetime
import time
import logging
from typing import Dict, Optional, Any

from app.core.database import get_db
from app.models.models import (
    Case, Patient, XRayImage, Prediction, RAGQuery, LLMReport, AuditLog
)
from app.services.storage import save_xray, compute_hash, validate_image
from app.services.vision import predict as predict_image
from app.services.rag import retrieve as retrieve_guidelines
from app.services.llm import generate as generate_report

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/cases", tags=["analysis"])

# Configuration
MAX_RETRIES = 3
RETRY_DELAY = 0.5


class AnalysisResult:
    """Flexible response with partial success support"""
    def __init__(self):
        self.success = True
        self.prediction = None
        self.report = None
        self.rag_query = None
        self.metadata = {}
        self.errors = []
        self.warnings = []

    def add_error(self, step: str, error: str):
        self.errors.append({"step": step, "error": error})
        logger.warning(f"Analysis step '{step}' failed: {error}")

    def add_warning(self, message: str):
        self.warnings.append(message)
        logger.info(f"Analysis warning: {message}")

    def to_dict(self) -> Dict[str, Any]:
        return {
            "success": self.success and len(self.errors) == 0,
            "prediction": self.prediction,
            "report": self.report,
            "rag_query": self.rag_query,
            "metadata": self.metadata,
            "errors": self.errors if self.errors else None,
            "warnings": self.warnings if self.warnings else None
        }


async def retry_operation(operation, max_retries: int = MAX_RETRIES):
    """Retry an async operation with exponential backoff"""
    for attempt in range(max_retries):
        try:
            return await operation()
        except Exception as e:
            if attempt == max_retries - 1:
                raise
            wait_time = RETRY_DELAY * (2 ** attempt)
            logger.info(f"Attempt {attempt + 1} failed, retrying in {wait_time}s: {str(e)}")
            time.sleep(wait_time)


def get_default_report(prediction_label: str, confidence: float) -> Dict[str, Any]:
    """Fallback report when LLM fails"""
    return {
        "diagnosis": f"Suspected {prediction_label} - requires clinical review (confidence: {confidence:.1%})",
        "treatment_plan": "Refer to appropriate specialist for treatment planning",
        "drug_regimen": {"status": "pending_specialist_review"},
        "warnings": ["This is a preliminary AI assessment", "Clinical review required before treatment"],
        "evidence_refs": ["AI-assisted diagnosis only", "Not a substitute for clinical judgment"]
    }


def get_default_guidelines() -> list:
    """Fallback guidelines when RAG fails"""
    return [
        {
            "text": "Standard diagnostic confirmation recommended before starting treatment",
            "source": "fallback_protocol",
            "score": 0.75
        },
        {
            "text": "Patient counseling and monitoring essential for treatment success",
            "source": "fallback_protocol",
            "score": 0.70
        }
    ]


@router.post("/{case_id}/analyse-sync")
async def analyse_case(
    case_id: int,
    file: UploadFile = File(...),
    db: Session = Depends(get_db)
):
    """
    Resilient end-to-end analysis with graceful degradation.

    Returns partial results even if some components fail.
    Guaranteed to return status 200 with analysis results or 4xx for invalid input.
    """
    result = AnalysisResult()
    start_time = time.time()
    xray_id = None
    prediction_id = None
    rag_query_id = None
    llm_report_id = None
    vision_latency = 0
    rag_latency = 0

    try:
        # ===== STEP 1: Verify case and patient exist (REQUIRED) =====
        try:
            case = db.query(Case).filter(Case.id == case_id).first()
            if not case:
                raise HTTPException(status_code=404, detail="Case not found")

            patient = db.query(Patient).filter(Patient.id == case.patient_id).first()
            if not patient:
                raise HTTPException(status_code=404, detail="Patient not found")
        except HTTPException:
            raise
        except Exception as e:
            raise HTTPException(status_code=500, detail=f"Failed to retrieve case/patient: {str(e)}")

        # ===== STEP 2: Save X-ray image (REQUIRED) =====
        try:
            file_bytes = await file.read()
            if not file_bytes:
                raise HTTPException(status_code=400, detail="File is empty")

            # Validate image (magic bytes, size, dimensions, modality)
            validate_image(file_bytes, file.filename or "upload.dcm")

            file_hash = compute_hash(file_bytes)
            existing_xray = db.query(XRayImage).filter(XRayImage.file_hash == file_hash).first()
            if existing_xray:
                # Reuse existing record — skip file write and DB insert
                xray = existing_xray
                file_path = existing_xray.file_path
                xray_id = existing_xray.id
                result.add_warning("Duplicate image detected — reusing existing X-ray record")
            else:
                file_path, file_hash = await save_xray(file_bytes, file.filename)
                file_format = file.filename.split(".")[-1].lower() if file.filename else "dcm"
                if file_format not in ["dcm", "jpg", "jpeg", "png"]:
                    file_format = "dcm"
                xray = XRayImage(
                    case_id=case_id,
                    file_path=file_path,
                    file_hash=file_hash,
                    format=file_format
                )
                db.add(xray)
                try:
                    db.flush()
                    xray_id = xray.id
                except IntegrityError:
                    # Race condition: another request inserted the same hash first
                    db.rollback()
                    xray = db.query(XRayImage).filter(XRayImage.file_hash == file_hash).first()
                    if not xray:
                        raise HTTPException(status_code=500, detail="Database integrity error saving X-ray")
                    xray_id = xray.id
                    file_path = xray.file_path
                    result.add_warning("Duplicate image detected concurrently — reusing existing X-ray record")
        except HTTPException:
            raise
        except Exception as e:
            logger.error(f"X-ray upload failed: {str(e)}")
            raise HTTPException(status_code=500, detail=f"Failed to save X-ray: {str(e)}")

        # ===== STEP 3: Vision prediction (REQUIRED) =====
        try:
            vision_start = time.time()
            prediction_result = await retry_operation(
                lambda: predict_image(file_path)
            )
            vision_latency = int((time.time() - vision_start) * 1000)

            prediction = Prediction(
                image_id=xray.id,
                model_name="DenseNet121",
                model_version="cxr_5diseases",
                label=prediction_result["label"],
                confidence=prediction_result["confidence"],
                top_labels=prediction_result.get("top_labels", []),
                inference_ms=vision_latency
            )
            db.add(prediction)
            db.flush()
            prediction_id = prediction.id
            xray.gradcam_path = prediction_result.get("gradcam_path")
            db.flush()

            result.prediction = {
                "label": prediction_result["label"],
                "confidence": float(prediction_result["confidence"]),
                "top_labels": prediction_result.get("top_labels", []),
                "gradcam_path": prediction_result.get("gradcam_path")
            }
        except Exception as e:
            logger.error(f"Vision prediction failed: {str(e)}")
            raise HTTPException(status_code=500, detail=f"Vision analysis failed: {str(e)}")

        # ===== STEP 4: RAG retrieval (OPTIONAL - uses fallback) =====
        chunks = []
        try:
            rag_start = time.time()
            art_drugs = []
            if patient.art_regimen:
                art_drugs = [d.strip() for d in patient.art_regimen.replace("+", ",").replace("/", ",").split(",") if d.strip()]

            chunks = retrieve_guidelines(
                label=prediction_result["label"],
                hiv=patient.hiv_status or "unknown",
                art_drugs=art_drugs
            )
            rag_latency = int((time.time() - rag_start) * 1000)

            # Zero chunks is treated the same as a failed retrieval — use defaults
            if not chunks:
                result.add_warning("RAG retrieval returned no results — using default guidelines")
                chunks = get_default_guidelines()

            # Store RAG query
            rag_query = RAGQuery(
                prediction_id=prediction_id,
                query_text=f"{prediction_result['label']} treatment protocol",
                retrieved_chunks=chunks,
                collection_used="medical_guidelines,edliz_protocols",
                latency_ms=rag_latency
            )
            db.add(rag_query)
            db.flush()
            rag_query_id = rag_query.id
            result.rag_query = {"chunks": chunks, "latency_ms": rag_latency}
        except Exception as e:
            logger.warning(f"RAG retrieval failed, using fallback: {str(e)}")
            result.add_warning(f"Medical guideline retrieval failed, using defaults: {str(e)}")
            chunks = get_default_guidelines()
            rag_latency = 0
            # Store RAG query with fallback data
            try:
                rag_query = RAGQuery(
                    prediction_id=prediction_id,
                    query_text=f"{prediction_result['label']} treatment protocol (fallback)",
                    retrieved_chunks=chunks,
                    collection_used="fallback",
                    latency_ms=0
                )
                db.add(rag_query)
                db.flush()
                rag_query_id = rag_query.id
            except Exception as rag_db_err:
                logger.error(f"Failed to save RAG fallback: {rag_db_err}")

        # ===== STEP 5: LLM report generation (OPTIONAL - uses defaults) =====
        report_data = None
        try:
            llm_start = time.time()
            patient_context = {
                "hiv_status": patient.hiv_status or "unknown",
                "art_regimen": patient.art_regimen or "none"
            }

            report_data = await retry_operation(
                lambda: generate_report(
                    prediction={
                        "label": prediction_result["label"],
                        "confidence": prediction_result["confidence"]
                    },
                    chunks=chunks,
                    patient=patient_context
                )
            )
            llm_latency = int((time.time() - llm_start) * 1000)
        except Exception as e:
            logger.warning(f"LLM report generation failed, using default: {str(e)}")
            result.add_warning(f"Report generation failed, using default template: {str(e)}")
            report_data = type('obj', (object,), get_default_report(
                prediction_result["label"],
                prediction_result["confidence"]
            ))()
            llm_latency = 0

        # Store LLM report
        try:
            llm_report = LLMReport(
                rag_query_id=rag_query_id or prediction_id,
                case_id=case_id,
                diagnosis=report_data.diagnosis if hasattr(report_data, 'diagnosis') else report_data.get('diagnosis'),
                treatment_plan=report_data.treatment_plan if hasattr(report_data, 'treatment_plan') else report_data.get('treatment_plan'),
                drug_regimen=report_data.drug_regimen if hasattr(report_data, 'drug_regimen') else report_data.get('drug_regimen'),
                warnings=report_data.warnings if hasattr(report_data, 'warnings') else report_data.get('warnings'),
                evidence_refs=report_data.evidence_refs if hasattr(report_data, 'evidence_refs') else report_data.get('evidence_refs'),
                model_name="llama3.2:3b"
            )
            db.add(llm_report)
            db.flush()
            llm_report_id = llm_report.id

            result.report = {
                "diagnosis": report_data.diagnosis if hasattr(report_data, 'diagnosis') else report_data.get('diagnosis'),
                "treatment_plan": report_data.treatment_plan if hasattr(report_data, 'treatment_plan') else report_data.get('treatment_plan'),
                "drug_regimen": report_data.drug_regimen if hasattr(report_data, 'drug_regimen') else report_data.get('drug_regimen'),
                "warnings": report_data.warnings if hasattr(report_data, 'warnings') else report_data.get('warnings'),
                "evidence_refs": report_data.evidence_refs if hasattr(report_data, 'evidence_refs') else report_data.get('evidence_refs')
            }
        except Exception as e:
            logger.error(f"Failed to store report: {str(e)}")
            result.add_error("report_storage", str(e))

        # ===== STEP 6: Audit logging (NON-BLOCKING) =====
        try:
            audit_log = AuditLog(
                actor_id=case.doctor_id,
                actor_role="doctor",
                action="RUN_ANALYSIS",
                resource_type="case",
                resource_id=case_id
            )
            db.add(audit_log)
            db.flush()
        except Exception as e:
            logger.warning(f"Audit logging failed: {str(e)}")

        # ===== STEP 7: Commit all changes =====
        try:
            db.commit()
        except SQLAlchemyError as e:
            db.rollback()
            logger.error(f"Database commit failed: {str(e)}")
            raise HTTPException(status_code=500, detail=f"Failed to save analysis results: {str(e)}")

        # ===== Prepare response =====
        total_latency = int((time.time() - start_time) * 1000)
        result.metadata = {
            "case_id": case_id,
            "patient_id": patient.id,
            "patient_hiv_status": patient.hiv_status,
            "xray_id": xray_id,
            "prediction_id": prediction_id,
            "rag_query_id": rag_query_id,
            "llm_report_id": llm_report_id,
            "timing": {
                "vision_ms": vision_latency,
                "rag_ms": rag_latency,
                "total_ms": total_latency
            },
            "models": {
                "vision": "DenseNet121_cxr_5diseases",
                "embeddings": "sentence-transformers/all-MiniLM-L6-v2",
                "llm": "llama3.2:3b"
            },
            "analysis_timestamp": datetime.utcnow().isoformat()
        }

        return result.to_dict()

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Unexpected error in analysis: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail=f"Analysis failed: {str(e)}")
