-- AI service uses the shared carenexus_db database.
-- Tables are created by SQLAlchemy (init_db) on startup.
-- This file grants the carenexus user full access.
GRANT ALL PRIVILEGES ON DATABASE carenexus_db TO carenexus;
