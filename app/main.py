from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from .database import Base, engine, run_migrations
from .routers import b2b_fees, dashboard, entries, expenses, jobs, settings

STATIC_DIR = Path(__file__).resolve().parent.parent / "static"


@asynccontextmanager
async def lifespan(_app: FastAPI):
    Base.metadata.create_all(bind=engine)
    run_migrations()
    yield


app = FastAPI(title="Income2", lifespan=lifespan)


@app.middleware("http")
async def no_cache_static(request, call_next):
    # SPA bez cache-bustingu w nazwach plików - bez tego nagłówka przeglądarka
    # po aktualizacji JS/CSS potrafi dalej serwować starą wersję z cache.
    response = await call_next(request)
    if not request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-cache"
    return response


for module in (jobs, entries, b2b_fees, expenses, settings, dashboard):
    app.include_router(module.router)

app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="static")
