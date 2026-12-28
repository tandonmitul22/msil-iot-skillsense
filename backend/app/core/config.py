"""Application settings. Every value comes from the environment (Kubernetes ConfigMap / Secret).

Nothing secret has a real default here. In the cluster, DATABASE_URL and JWT_SECRET are
injected from a Kubernetes Secret (ADR-9).
"""

from functools import lru_cache

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="SKILLSENSE_", case_sensitive=False, extra="ignore")

    app_name: str = "skillsense"
    environment: str = Field(default="dev", description="dev | ec2 | lan")
    log_level: str = "INFO"

    # Read without the prefix so Alembic (db/migrations/env.py) and the app share one variable.
    database_url: SecretStr | None = Field(default=None, validation_alias="DATABASE_URL")
    db_pool_size: int = 5
    db_connect_timeout_s: int = 3

    jwt_secret: SecretStr | None = Field(default=None, validation_alias="JWT_SECRET")
    jwt_algorithm: str = "HS256"
    jwt_access_ttl_min: int = 30

    upload_dir: str = "/data/uploads"  # mounted volume (ADR-7)
    cors_origins: list[str] = []


@lru_cache
def get_settings() -> Settings:
    return Settings()
