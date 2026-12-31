"""Application settings. Every value comes from the environment (Kubernetes ConfigMap / Secret).

Nothing secret has a real default here. In the cluster, DATABASE_URL, JWT_SECRET and HR_SOURCE_URL are
injected from a Kubernetes Secret (ADR-9).
"""

from functools import lru_cache
from pathlib import Path
from typing import Literal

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
    # The refresh token rides in an httpOnly, SameSite=Strict cookie on /api/v1/auth. Secure is on: the ingress
    # serves HTTPS. Only a plain-http dev server may turn it off (SKILLSENSE_REFRESH_COOKIE_SECURE=false).
    refresh_cookie_secure: bool = True
    # One plant per install: tablets sign in without sending a plant. Unset = the only plant in the database.
    install_plant_code: str | None = None

    # HR sync (app/jobs/hr_sync.py, docs/hr-feed.md). URL is an SQLAlchemy URL to the HR database (secret).
    hr_source: Literal["db", "csv"] = "db"  # csv = the fake dev sample at hr_sample_path (dev only)
    hr_source_url: SecretStr | None = Field(default=None, validation_alias="HR_SOURCE_URL")
    hr_source_view: str = "skillsense_employees"
    hr_sample_path: str = str(Path(__file__).resolve().parents[3] / "db" / "seed" / "hr-sample.csv")
    hr_column_map: dict[str, str] = {}  # logical column -> HR column, e.g. {"emp_no": "PERNR"}; unset = same name
    # HR department code -> shop code, e.g. SKILLSENSE_HR_SHOP_MAP='{"AS3": "PA-AS1"}'. Empty: a department code that
    # is itself a shop code still maps; any other row is skipped and reported.
    hr_shop_map: dict[str, str] = {}
    hr_overlap_min: int = Field(default=60, ge=0)  # a delta re-reads this many minutes before the last watermark
    # Feed layout preset (issues 31/32): iot_smm = the iot-smm-staff-details-temp table
    # (staff_id, plant_id/shop_id ints,
    # empl_status_hcv, old_staff_id, ...). Empty = the hr-feed.md layout. An explicit hr_column_map still wins.
    hr_preset: Literal["", "iot_smm"] = ""
    hr_status_map: dict[
        str, str
    ] = {}  # HR status value -> active | inactive | left (iot_smm); unknown values go to review
    hr_category_map: dict[str, str] = {}  # HR type / sub_category -> category code (iot_smm)

    # Stations (MSIL rules). Training codes of the Maru A / AR operator test and of the station OJT training (MSIL
    # control numbers): the default for a plant whose codes are not set on the developer admin page (plant row,
    # 0011; the web client reads them from GET /me). Also the
    # employee categories who work on the line, and the category given to a person first seen in a deployment master.
    stations_maru_code: str = "AS1-TE-022"
    stations_ojt_code: str = "TR-031"
    stations_floor_categories: list[str] = ["FTE", "RA", "APP", "CW"]
    stations_new_person_category: str = "RA"

    upload_dir: str = "/data/uploads"  # mounted volume (ADR-7)
    photo_max_bytes: int = 2 * 1024 * 1024
    # Training slides (PPT, PPTX, PDF) per file. Keep the ingress body limit above this (deploy/values-*.yaml).
    material_max_bytes: int = 50 * 1024 * 1024
    import_max_bytes: int = 5 * 1024 * 1024
    cors_origins: list[str] = []


@lru_cache
def get_settings() -> Settings:
    return Settings()
