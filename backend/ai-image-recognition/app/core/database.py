import os
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker, declarative_base
from dotenv import load_dotenv

load_dotenv()

# Get database URL from environment variable
DATABASE_URL = os.getenv(
    "DATABASE_URL",
    "postgresql://carenexus:local_dev_password@postgres-db:5432/carenexus_db"
)

# Create database engine with proper connection pool management
engine = create_engine(
    DATABASE_URL,
    pool_size=20,  # Increased pool size for handling concurrent streaming requests
    max_overflow=10,  # Additional connections if pool is exhausted
    pool_timeout=30,  # Wait 30 seconds before timing out on pool exhaustion
    pool_pre_ping=True,  # Test connections before using them
    pool_recycle=3600,  # Recycle connections every hour to prevent stale connections
    pool_reset_on_return='rollback',  # Rollback any uncommitted transactions on return
    echo=False  # Set to True for SQL logging
)

# Create session factory
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

# Base class for models
Base = declarative_base()


def get_db():
    """Dependency for getting database session in FastAPI routes"""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def get_db_session():
    """Direct session creation for streaming endpoints (not a dependency)"""
    return SessionLocal()


def init_db():
    """Initialize the database - create all tables"""
    from app.models import (
        Patient, Case, XRayImage, Prediction,
        RAGQuery, LLMReport, DocumentChunk, AuditLog
    )
    Base.metadata.create_all(bind=engine)
    _migrate_system_id_columns()


def _migrate_system_id_columns():
    """Idempotent migration: add system_id columns if they don't exist."""
    from sqlalchemy import text
    stmts = [
        "ALTER TABLE patients ADD COLUMN IF NOT EXISTS system_id VARCHAR(50) UNIQUE",
        "ALTER TABLE cases ADD COLUMN IF NOT EXISTS patient_system_id VARCHAR(50)",
        "ALTER TABLE cases ADD COLUMN IF NOT EXISTS doctor_system_id VARCHAR(50)",
        "ALTER TABLE cases ALTER COLUMN patient_id DROP NOT NULL",
        "CREATE INDEX IF NOT EXISTS ix_patients_system_id ON patients (system_id)",
        "CREATE INDEX IF NOT EXISTS ix_cases_patient_system_id ON cases (patient_system_id)",
    ]
    with engine.begin() as conn:
        for stmt in stmts:
            try:
                conn.execute(text(stmt))
            except Exception:
                pass
