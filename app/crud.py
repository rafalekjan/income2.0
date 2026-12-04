from datetime import date
from typing import TypeVar

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import models
from .calculations import DEFAULT_YEAR_SETTINGS, SETTINGS_FIELDS

T = TypeVar("T")


# ---------- Pomocnicze ----------

def _assign(obj: T, data: dict) -> T:
    # data pochodzi zwykle z model_dump(exclude_unset=True) - zawiera tylko
    # pola faktycznie przesłane przez klienta, więc jawny null (np.
    # wyczyszczenie daty zakończenia) też trzeba zapisać.
    for key, value in data.items():
        setattr(obj, key, value)
    return obj


def _commit(db: Session, obj: T) -> T:
    db.commit()
    db.refresh(obj)
    return obj


def _create(db: Session, obj: T) -> T:
    db.add(obj)
    return _commit(db, obj)


def _delete(db: Session, obj) -> None:
    db.delete(obj)
    db.commit()


def month_bounds(year: int, month: int) -> tuple[date, date]:
    """[pierwszy dzień miesiąca, pierwszy dzień kolejnego miesiąca)."""
    start = date(year, month, 1)
    end = date(year + 1, 1, 1) if month == 12 else date(year, month + 1, 1)
    return start, end


def previous_month(year: int, month: int) -> tuple[int, int]:
    return (year - 1, 12) if month == 1 else (year, month - 1)


def _any_job_active_in_month(db: Session, year: int, month: int, *conditions) -> bool:
    month_start, month_end = month_bounds(year, month)
    stmt = select(models.Job.id).where(
        models.Job.start_date < month_end,
        models.Job.end_date.is_(None) | (models.Job.end_date >= month_start),
        *conditions,
    )
    return db.scalars(stmt).first() is not None


# ---------- Prace ----------

def get_jobs(db: Session, include_ended: bool = True) -> list[models.Job]:
    stmt = select(models.Job).order_by(models.Job.start_date)
    if not include_ended:
        stmt = stmt.where(models.Job.end_date.is_(None))
    return list(db.scalars(stmt))


def get_job(db: Session, job_id: int) -> models.Job | None:
    return db.get(models.Job, job_id)


def create_job(db: Session, data: dict) -> models.Job:
    job = models.Job(**data)
    # Stawka podana przy tworzeniu pracy B2B to pierwsza pozycja historii -
    # obowiązuje od miesiąca rozpoczęcia pracy.
    if job.type == models.JobType.B2B and job.default_hourly_rate is not None:
        job.rates.append(models.JobRate(
            year=job.start_date.year, month=job.start_date.month, hourly_rate=job.default_hourly_rate,
        ))
    return _create(db, job)


def update_job(db: Session, job: models.Job, data: dict) -> models.Job:
    return _commit(db, _assign(job, data))


def delete_job(db: Session, job: models.Job) -> None:
    _delete(db, job)


def has_active_uop(db: Session, year: int, month: int) -> bool:
    return _any_job_active_in_month(db, year, month, models.Job.type == models.JobType.UOP)


def any_active_vat_payer(db: Session, year: int, month: int) -> bool:
    return _any_job_active_in_month(
        db, year, month, models.Job.type == models.JobType.B2B, models.Job.vat_payer.is_(True)
    )


# ---------- Historia stawek ----------

def _ym(year: int, month: int) -> int:
    return year * 12 + month - 1


def _job_rates(db: Session, job_id: int) -> list[models.JobRate]:
    stmt = (
        select(models.JobRate)
        .where(models.JobRate.job_id == job_id)
        .order_by(models.JobRate.year, models.JobRate.month)
    )
    return list(db.scalars(stmt))


def _apply_rate(db: Session, job_id: int, start: int, end: int | None, rate: float) -> dict:
    """Ustawia stawkę we wpisach pracy z miesięcy [start, end) i przelicza
    przychód netto (godziny × stawka). Wpisy ZAFAKTUROWANE zostają bez zmian -
    trzymają faktyczną stawkę z faktury. Wpisy bez godzin i bez stawki (np.
    sama kwota netto) też są pomijane."""
    updated = skipped_invoiced = 0
    for entry in db.scalars(select(models.MonthlyEntry).where(models.MonthlyEntry.job_id == job_id)):
        ym = _ym(entry.year, entry.month)
        if ym < start or (end is not None and ym >= end):
            continue
        if entry.hours is None and entry.hourly_rate is None:
            continue
        new_net = round(entry.hours * rate, 2) if entry.hours is not None else entry.net_revenue
        if entry.hourly_rate == rate and entry.net_revenue == new_net:
            continue
        if entry.invoiced:
            skipped_invoiced += 1
            continue
        entry.hourly_rate = rate
        entry.net_revenue = new_net
        updated += 1
    return {"updated": updated, "skipped_invoiced": skipped_invoiced}


def _sync_current_rate(db: Session, job: models.Job) -> None:
    rates = _job_rates(db, job.id)
    job.default_hourly_rate = rates[-1].hourly_rate if rates else None


def set_job_rate(db: Session, job: models.Job, year: int, month: int, hourly_rate: float) -> dict:
    """Dodaje (albo zmienia) stawkę obowiązującą od danego miesiąca i stosuje
    ją do wpisów aż do następnej zmiany stawki."""
    existing = db.scalars(select(models.JobRate).where(
        models.JobRate.job_id == job.id, models.JobRate.year == year, models.JobRate.month == month,
    )).first()
    if existing is None:
        db.add(models.JobRate(job_id=job.id, year=year, month=month, hourly_rate=hourly_rate))
    else:
        existing.hourly_rate = hourly_rate
    db.flush()

    start = _ym(year, month)
    later = [_ym(r.year, r.month) for r in _job_rates(db, job.id) if _ym(r.year, r.month) > start]
    result = _apply_rate(db, job.id, start, min(later) if later else None, hourly_rate)
    _sync_current_rate(db, job)
    db.commit()
    return result


def delete_job_rate(db: Session, job: models.Job, rate: models.JobRate) -> dict:
    """Usuwa pozycję historii. Wpisy z jej okresu wracają do stawki
    poprzedniej (jeśli taka jest - inaczej zostają bez zmian)."""
    start = _ym(rate.year, rate.month)
    others = [r for r in _job_rates(db, job.id) if r.id != rate.id]
    previous = [r for r in others if _ym(r.year, r.month) < start]
    later = [_ym(r.year, r.month) for r in others if _ym(r.year, r.month) > start]
    db.delete(rate)
    db.flush()

    result = {"updated": 0, "skipped_invoiced": 0}
    if previous:
        result = _apply_rate(db, job.id, start, min(later) if later else None, previous[-1].hourly_rate)
    _sync_current_rate(db, job)
    db.commit()
    return result


def get_job_rate(db: Session, job_id: int, rate_id: int) -> models.JobRate | None:
    rate = db.get(models.JobRate, rate_id)
    return rate if rate is not None and rate.job_id == job_id else None


# ---------- Wpisy miesięczne ----------

def get_entries(db: Session, year: int | None = None, job_id: int | None = None) -> list[models.MonthlyEntry]:
    stmt = select(models.MonthlyEntry)
    if year is not None:
        stmt = stmt.where(models.MonthlyEntry.year == year)
    if job_id is not None:
        stmt = stmt.where(models.MonthlyEntry.job_id == job_id)
    stmt = stmt.order_by(models.MonthlyEntry.year, models.MonthlyEntry.month)
    return list(db.scalars(stmt))


def get_entry(db: Session, entry_id: int) -> models.MonthlyEntry | None:
    return db.get(models.MonthlyEntry, entry_id)


def get_distinct_years(db: Session) -> list[int]:
    entry_years = set(db.scalars(select(models.MonthlyEntry.year)))
    fee_years = set(db.scalars(select(models.MonthlyB2BFees.year)))
    return sorted(entry_years | fee_years)


def upsert_entry(db: Session, data: dict) -> models.MonthlyEntry:
    stmt = select(models.MonthlyEntry).where(
        models.MonthlyEntry.job_id == data["job_id"],
        models.MonthlyEntry.year == data["year"],
        models.MonthlyEntry.month == data["month"],
    )
    entry = db.scalars(stmt).first()
    if entry is None:
        return _create(db, models.MonthlyEntry(**data))
    return _commit(db, _assign(entry, data))


def delete_entry(db: Session, entry: models.MonthlyEntry) -> None:
    _delete(db, entry)


def total_invoiced_b2b_revenue(db: Session, year: int, month: int) -> float:
    stmt = (
        select(models.MonthlyEntry)
        .join(models.Job)
        .where(
            models.Job.type == models.JobType.B2B,
            models.MonthlyEntry.year == year,
            models.MonthlyEntry.month == month,
            models.MonthlyEntry.invoiced.is_(True),
        )
    )
    return sum(e.net_revenue for e in db.scalars(stmt))


# ---------- Opłaty B2B ----------

def get_b2b_fees_for_year(db: Session, year: int) -> list[models.MonthlyB2BFees]:
    stmt = select(models.MonthlyB2BFees).where(models.MonthlyB2BFees.year == year).order_by(models.MonthlyB2BFees.month)
    return list(db.scalars(stmt))


def get_all_b2b_fees(db: Session) -> list[models.MonthlyB2BFees]:
    return list(db.scalars(select(models.MonthlyB2BFees)))


def upsert_b2b_fees(db: Session, data: dict) -> models.MonthlyB2BFees:
    existing = db.get(models.MonthlyB2BFees, {"year": data["year"], "month": data["month"]})
    if existing is None:
        return _create(db, models.MonthlyB2BFees(**data))
    return _commit(db, _assign(existing, data))


# ---------- Ustawienia roczne ----------

def get_year_settings(db: Session, year: int) -> models.YearSettings:
    """Ustawienia na dany rok; jeśli jeszcze nie istnieją, tworzy je jako kopię
    najbliższego wcześniejszego roku (albo wartości domyślnych)."""
    settings = db.get(models.YearSettings, year)
    if settings is not None:
        return settings

    stmt = (
        select(models.YearSettings)
        .where(models.YearSettings.year < year)
        .order_by(models.YearSettings.year.desc())
    )
    previous = db.scalars(stmt).first()
    if previous is not None:
        values = {field: getattr(previous, field) for field in SETTINGS_FIELDS}
    else:
        values = dict(DEFAULT_YEAR_SETTINGS)

    return _create(db, models.YearSettings(year=year, **values))


def update_year_settings(db: Session, year: int, data: dict) -> models.YearSettings:
    return _commit(db, _assign(get_year_settings(db, year), data))


def list_year_settings(db: Session) -> list[models.YearSettings]:
    return list(db.scalars(select(models.YearSettings).order_by(models.YearSettings.year)))


# ---------- Wydatki ----------

def get_expense_years(db: Session) -> list[int]:
    return sorted(set(db.scalars(select(models.Expense.year))))


def get_all_expenses(db: Session) -> list[models.Expense]:
    return list(db.scalars(select(models.Expense)))


def get_distinct_expense_names(db: Session) -> list[str]:
    return sorted(set(db.scalars(select(models.Expense.name))))


def get_transfer_category_names(db: Session) -> list[str]:
    return sorted(db.scalars(select(models.ExpenseTransferCategory.name)))


def add_transfer_category(db: Session, name: str) -> None:
    if db.get(models.ExpenseTransferCategory, name) is None:
        db.add(models.ExpenseTransferCategory(name=name))
        db.commit()


def remove_transfer_category(db: Session, name: str) -> None:
    existing = db.get(models.ExpenseTransferCategory, name)
    if existing is not None:
        _delete(db, existing)


def get_expenses(db: Session, year: int, month: int | None = None) -> list[models.Expense]:
    stmt = select(models.Expense).where(models.Expense.year == year)
    if month is not None:
        stmt = stmt.where(models.Expense.month == month)
    stmt = stmt.order_by(models.Expense.month, models.Expense.id)
    return list(db.scalars(stmt))


def get_expense(db: Session, expense_id: int) -> models.Expense | None:
    return db.get(models.Expense, expense_id)


def create_expense(db: Session, data: dict) -> models.Expense:
    return _create(db, models.Expense(**data))


def update_expense(db: Session, expense: models.Expense, data: dict) -> models.Expense:
    return _commit(db, _assign(expense, data))


def delete_expense(db: Session, expense: models.Expense) -> None:
    _delete(db, expense)


def end_expense_from_month(db: Session, year: int, month: int, name: str) -> int:
    """Kończy pozycję `name` od podanego miesiąca: usuwa ten i wszystkie
    kolejne miesiące w danym roku (wcześniejsze zostają). Odpowiednik daty
    zakończenia dla pracy."""
    stmt = select(models.Expense).where(
        models.Expense.year == year,
        models.Expense.month >= month,
        models.Expense.name == name,
    )
    items = list(db.scalars(stmt))
    for item in items:
        db.delete(item)
    db.commit()
    return len(items)


def copy_expenses_from_previous_month(db: Session, year: int, month: int) -> list[models.Expense]:
    """Kopiuje pozycje z poprzedniego miesiąca (kwoty; zawsze jako
    niezapłacone) do wskazanego miesiąca.

    Pomija nazwy, które w docelowym miesiącu już istnieją - inaczej powstałyby
    duplikaty, co psuje widok "jedna kolumna = jedna nazwa" w Wydatkach."""
    source = get_expenses(db, *previous_month(year, month))
    existing_names = {e.name for e in get_expenses(db, year, month)}
    created = [
        models.Expense(year=year, month=month, name=item.name, amount=item.amount, paid=False)
        for item in source
        if item.name not in existing_names
    ]
    db.add_all(created)
    db.commit()
    for expense in created:
        db.refresh(expense)
    return created
