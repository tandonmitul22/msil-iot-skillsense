"""Application settings. Every value comes from the environment (Kubernetes ConfigMap / Secret).

Nothing secret has a real default here. In the cluster, DATABASE_URL, JWT_SECRET and HR_SOURCE_URL are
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
    jwt_access_ttl_min: int = 15
    jwt_refresh_ttl_h: int = 12
    jwt_join_ttl_min: int = 15  # QR join token shown in an exam room

    # argon2id cost (OWASP minimum: 19 MiB, t=2, p=1). Kept small for the 256 MiB backend pod.
    argon2_time_cost: int = 2
    argon2_memory_kib: int = 19456
    argon2_parallelism: int = 1

    # Sign-in limits, counted per login / per employee number (tablets share Wi-Fi IPs).
    login_max_failures: int = 5
    login_window_s: int = 900
    otp_ttl_s: int = 300
    otp_max_attempts: int = 3
    otp_max_requests: int = 3  # new codes per employee per login_window_s
    otp_delivery: str = Field(default="none", description="none | log (log is refused outside dev)")

    # HR sync (app/jobs/hr_sync.py). URL is an SQLAlchemy URL to the HR database (secret: has credentials).
    hr_source_url: SecretStr | None = Field(default=None, validation_alias="HR_SOURCE_URL")
    hr_source_view: str = "skillsense_employees"
    hr_shop_map: dict[str, str] = {"AS3": "PA-AS1"}  # HR department code -> shop code

    upload_dir: str = "/data/uploads"  # mounted volume (ADR-7)
    photo_max_bytes: int = 2 * 1024 * 1024
    import_max_bytes: int = 5 * 1024 * 1024
    cors_origins: list[str] = []


@lru_cache
def get_settings() -> Settings:
    return Settings()
