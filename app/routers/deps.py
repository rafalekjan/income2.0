from fastapi import Depends, HTTPException
from sqlalchemy.orm import Session

from .. import crud, models
from ..database import get_db


def _or_404(obj, detail: str):
    if obj is None:
        raise HTTPException(status_code=404, detail=detail)
    return obj


def job_or_404(job_id: int, db: Session = Depends(get_db)) -> models.Job:
    return _or_404(crud.get_job(db, job_id), "Praca nie znaleziona")


def entry_or_404(entry_id: int, db: Session = Depends(get_db)) -> models.MonthlyEntry:
    return _or_404(crud.get_entry(db, entry_id), "Wpis nie znaleziony")


def expense_or_404(expense_id: int, db: Session = Depends(get_db)) -> models.Expense:
    return _or_404(crud.get_expense(db, expense_id), "Wydatek nie znaleziony")


def ensure_job_exists(db: Session, job_id: int) -> None:
    _or_404(crud.get_job(db, job_id), "Praca nie znaleziona")
