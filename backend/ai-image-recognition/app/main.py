import logging
import os

import requests
from datetime import datetime
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import files, analyse
from app.api.routes.analyse import shortcut_router
from app.api import patients, cases, rag, analysis, model_management

from app.core.database import init_db, SessionLocal
from app.core.ollama_init import initialize_ollama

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

app.include_router(patients.router, tags=["Patients"])
app.include_router(cases.router, tags=["Cases"])
app.include_router(rag.router, tags=["RAG"])
app.include_router(analysis.router, tags=["Analysis"])
app.include_router(analyse.router, tags=["Streaming Analysis"])
app.include_router(shortcut_router, tags=["Streaming Analysis"])
app.include_router(files.router, tags=["Files"])
app.include_router(model_management.router, tags=["Model Management"])


# ── Startup ───────────────────────────────────────────────────────────────────

@app.on_event("startup")
def startup_event():
    """Initialise database, Ollama, and preload the vision model."""
    init_db()
    initialize_ollama()

    # Preload vision model — avoids cold-start latency on the first request
    from app.services.vision import load_model, WEIGHTS_PATH
    require_weights = os.getenv("REQUIRE_MODEL_WEIGHTS", "false").lower() == "true"

    if not WEIGHTS_PATH.exists():
        if require_weights:
            raise RuntimeError(
                f"Vision model weights not found at {WEIGHTS_PATH}. "
                "Mount the model file or set REQUIRE_MODEL_WEIGHTS=false."
            )
        logger.warning(
            "Vision model weights not found at %s — running with untrained model. "
            "Set REQUIRE_MODEL_WEIGHTS=true to block startup until weights are present.",
            WEIGHTS_PATH
        )
    else:
        try:
            load_model()
            logger.info("Vision model preloaded successfully from %s", WEIGHTS_PATH)
        except Exception as exc:
            if require_weights:
                raise
            logger.error("Failed to preload vision model: %s", exc)


# ── Health & utility endpoints ────────────────────────────────────────────────

@app.get("/")
def read_root():
    return {
        "message": "Carenexus AI Backend is running",
        "status": "healthy",
        "version": "1.0.0"
    }


@app.get("/health")
def health_check():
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


@app.get("/docs/routes")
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


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
