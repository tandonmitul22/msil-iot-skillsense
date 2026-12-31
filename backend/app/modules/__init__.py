"""Feature modules. Each sub-package `app.modules.<name>` exposes `router: fastapi.APIRouter`.

Routers are found automatically by `include_module_routers`, so modules never edit app/main.py.
Paths inside a router are relative to /api/v1 (e.g. "/plants/{plant_id}/trainings").
"""

import importlib
import pkgutil

from fastapi import Depends, FastAPI


def include_module_routers(app: FastAPI, prefix: str = "/api/v1") -> list[str]:
    found: list[str] = []
    from app.modules.org.gate import function_gate  # role switches in front of every route

    for info in pkgutil.iter_modules(__path__):
        if not info.ispkg:
            continue
        mod = importlib.import_module(f"{__name__}.{info.name}")
        router = getattr(mod, "router", None)
        if router is not None:
            app.include_router(router, prefix=prefix, dependencies=[Depends(function_gate)])
            found.append(info.name)
    return found
