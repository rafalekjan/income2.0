from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from .. import crud, models, schemas
from ..database import get_db
from .deps import ensure_job_exists, entry_or_404

router = APIRouter(prefix="/api/entries", tags=["entries"])


@router.get("/years", response_model=list[int])
def list_years(db: Session = Depends(get_db)):
    return crud.get_distinct_years(db)


@router.get("", response_model=list[schemas.EntryOut])
def list_entries(year: int | None = None, job_id: int | None = None, db: Session = Depends(get_db)):
    return crud.get_entries(db, year=year, job_id=job_id)


@router.post("", response_model=schemas.EntryOut)
def upsert_entry(entry: schemas.EntryUpsert, db: Session = Depends(get_db)):
    ensure_job_exists(db, entry.job_id)
    return crud.upsert_entry(db, entry.model_dump())


@router.post("/propagate-rate")
def propagate_rate(payload: schemas.RatePropagate, db: Session = Depends(get_db)):
    ensure_job_exists(db, payload.job_id)
    updated = crud.propagate_hourly_rate(db, payload.job_id, payload.year, payload.month, payload.hourly_rate)
    return {"updated_months": updated}


@router.delete("/{entry_id}")
def delete_entry(existing: models.MonthlyEntry = Depends(entry_or_404), db: Session = Depends(get_db)):
    crud.delete_entry(db, existing)
    return {"ok": True}
