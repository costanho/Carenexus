import logging
import os

from importlib.util import find_spec
from datetime import datetime
from fastapi import APIRouter, Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from app.core.security import verify_internal_key
from app.services import vision

# Readiness must still be available on installations missing the case mappings.
HAS_CASE_MODELS = find_spec("app.models") is not None and find_spec("app.models.models") is not None

logger = logging.getLogger(__name__)

app = FastAPI(
    title="CareNexus AI Service",
    description="TB screening and clinical decision support — part of the CareNexus platform",
    version="1.0.0"
)

# ── CORS ─────────────────────────────────────────────────────────────────────

ALLOWED_ORIGINS = [
    "http://localhost:3000",
    "http://localhost:9000",
    "http://localhost:8080",
    "http://127.0.0.1:3000",
    "http://carenexus-api:9000",
]

extra = os.getenv("CORS_ALLOWED_ORIGINS", "")
if extra:
    ALLOWED_ORIGINS.extend([u.strip() for u in extra.split(",") if u.strip()])

if os.getenv("ENVIRONMENT", "development") == "development":
    ALLOWED_ORIGINS.append("*")

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    max_age=3600,
)

# ── No timeout middleware needed ──────────────────────────────────────────────
# LLM timeout is enforced inside llm.generate() via asyncio.wait_for +
# asyncio.to_thread. Wrapping the ASGI app in asyncio.wait_for() breaks
# multipart body delivery because Uvicorn's receive() must be awaited from
# the connection's own coroutine, not from an inner Task created by wait_for.

# ── Routers ───────────────────────────────────────────────────────────────────

def require_ready():
    if not HAS_CASE_MODELS or not vision.model_loaded():
        raise HTTPException(status_code=503, detail="Imaging analysis is unavailable")


if HAS_CASE_MODELS:
    from app.api.routes import files, analyse
    from app.api import patients, cases, rag, analysis, model_management

    private = APIRouter(dependencies=[Depends(verify_internal_key), Depends(require_ready)])
    private.include_router(patients.router, tags=["Patients"])
    private.include_router(cases.router, tags=["Cases"])
    private.include_router(rag.router, tags=["RAG"])
    private.include_router(analysis.router, tags=["Analysis"])
    private.include_router(analyse.router, tags=["Streaming Analysis"])
    private.include_router(analyse.shortcut_router, tags=["Streaming Analysis"])
    private.include_router(files.router, tags=["Files"])
    private.include_router(model_management.router, tags=["Model Management"])
    app.include_router(private)


@app.on_event("startup")
def startup_event():
    required = os.getenv("REQUIRE_MODEL_WEIGHTS", "false").lower() == "true"
    if not HAS_CASE_MODELS:
        logger.warning("Imaging unavailable: the case database mappings are missing")
        if required:
            raise RuntimeError("The imaging database mappings are required")
        return
    try:
        vision.load_model()
    except Exception:
        logger.warning("Imaging unavailable: the trained vision checkpoint could not be loaded", exc_info=True)
        if required:
            raise
        return

    from app.core.database import init_db
    from app.core.ollama_init import initialize_ollama
    init_db()
    initialize_ollama()


@app.get("/ready", dependencies=[Depends(verify_internal_key)])
def ready():
    return {"available": HAS_CASE_MODELS and vision.model_loaded()}


# ── Health & utility endpoints ────────────────────────────────────────────────

@app.get("/")
def read_root():
    return {
        "message": "Carenexus AI Backend is running",
        "status": "healthy",
        "version": "1.0.0"
    }


@app.get("/health", dependencies=[Depends(verify_internal_key)])
def health_check():
    if not HAS_CASE_MODELS or not vision.model_loaded():
        return {
            "status": "degraded",
            "timestamp": datetime.utcnow().isoformat(),
            "services": {"database": "not_checked", "imaging": "unavailable"},
        }

    import requests
    from app.core.database import SessionLocal
    health_status = {
        "status": "ok",
        "timestamp": datetime.utcnow().isoformat(),
        "services": {}
    }

    # Database
    try:
        from sqlalchemy import text
        db = SessionLocal()
        db.execute(text("SELECT 1"))
        db.close()
        health_status["services"]["database"] = "ok"
    except Exception as e:
        health_status["services"]["database"] = f"error: {str(e)}"
        health_status["status"] = "degraded"

    # ChromaDB
    try:
        from app.services.rag import client
        if client is not None:
            client.list_collections()
            health_status["services"]["chromadb"] = "ok"
        else:
            health_status["services"]["chromadb"] = "not_initialized"
    except Exception as e:
        health_status["services"]["chromadb"] = f"error: {str(e)}"

    # Ollama
    try:
        ollama_url = os.getenv("OLLAMA_HOST", "http://carenexus-ollama:11434")
        response = requests.get(f"{ollama_url}/api/tags", timeout=5)
        if response.status_code == 200:
            health_status["services"]["ollama"] = "ok"
        else:
            health_status["services"]["ollama"] = f"error: status {response.status_code}"
    except Exception as e:
        health_status["services"]["ollama"] = f"error: {str(e)}"

    error_services = [
        s for s, st in health_status["services"].items() if "error" in str(st).lower()
    ]
    if error_services:
        health_status["status"] = "degraded"
        health_status["errors"] = error_services

    return health_status


@app.get("/docs/routes", dependencies=[Depends(verify_internal_key)])
def get_routes_list():
    routes = [
        {
            "path": route.path,
            "methods": list(route.methods),
            "name": route.name,
            "tags": getattr(route, "tags", [])
        }
        for route in app.routes
        if hasattr(route, "methods")
    ]
    return {"routes": routes, "total": len(routes)}


if not HAS_CASE_MODELS:
    @app.api_route("/{path:path}", methods=["GET", "POST", "PUT", "DELETE", "PATCH"],
                   dependencies=[Depends(verify_internal_key)])
    def unavailable(path: str):
        raise HTTPException(status_code=503, detail="Imaging analysis is unavailable")


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
