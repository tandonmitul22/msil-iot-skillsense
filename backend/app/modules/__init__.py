"""Feature modules. Each sub-package `app.modules.<name>` exposes `router: fastapi.APIRouter`.

Routers are found automatically by `include_module_routers`, so modules never edit app/main.py.
Paths inside a router are relative to /api/v1 (e.g. "/plants/{plant_id}/trainings").
"""

import importlib
import pkgutil

from fastapi import FastAPI


def include_module_routers(app: FastAPI, prefix: str = "/api/v1") -> list[str]:
    found: list[str] = []
    for info in pkgutil.iter_modules(__path__):
        if not info.ispkg:
            continue
        mod = importlib.import_module(f"{__name__}.{info.name}")
        router = getattr(mod, "router", None)
        if router is not None:
            app.include_router(router, prefix=prefix)
            found.append(info.name)
    return found
