"""Skillsense API entry point. Run: uvicorn app.main:app --host 0.0.0.0 --port 8000"""

from typing import Any

from fastapi import FastAPI, Response, status
from sqlalchemy import create_engine, text
from sqlalchemy.exc import SQLAlchemyError

from app.core.config import get_settings
from app.core.errors import install_error_handlers
from app.modules import include_module_routers

app = FastAPI(title="Skillsense API", version="0.1.0")
install_error_handlers(app)
include_module_routers(app)


@app.get("/healthz", tags=["ops"])
def healthz() -> dict[str, str]:
    """Liveness: the process is up. Never touches the database."""
    return {"status": "ok"}


@app.get("/readyz", tags=["ops"])
def readyz(response: Response) -> dict[str, Any]:
    """Readiness: the database answers `SELECT 1`. 503 when it does not or is not configured."""
    settings = get_settings()
    if settings.database_url is None:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return {"status": "not_ready", "database": "not_configured"}
    # shortcut: a fresh engine per probe; switch to the shared app engine once W2 adds app/db.py.
    engine = create_engine(
        settings.database_url.get_secret_value(),
        pool_pre_ping=True,
        connect_args={"connect_timeout": settings.db_connect_timeout_s},
    )
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
    except SQLAlchemyError:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return {"status": "not_ready", "database": "unreachable"}
    finally:
        engine.dispose()
    return {"status": "ready", "database": "ok"}
