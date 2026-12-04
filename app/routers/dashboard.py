from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from .. import reports, schemas
from ..database import get_db

router = APIRouter(prefix="/api/dashboard", tags=["dashboard"])


@router.get("/summary", response_model=list[schemas.YearSummary])
def summary(db: Session = Depends(get_db)):
    return reports.yearly_summary(db)


@router.get("/monthly-series", response_model=list[schemas.MonthPoint])
def monthly_series(db: Session = Depends(get_db)):
    return reports.monthly_series(db)
