"""Agregacje dla Dashboardu.

Wszystko - przychód (UoP i B2B), VAT należny oraz opłaty ZUS/PIT/VAT - liczy
się do jednego, tego samego miesiąca pracy/faktury. Żadnego przesunięcia
między miesiącami.

Dochód = UoP + przychód B2B + VAT należny (pobrany od klienta razem z fakturą)
         − ZUS − PIT − VAT faktycznie zapłacony do US.
Opłaty B2B z danego miesiąca liczą się tylko wtedy, gdy w tym miesiącu była
jakakolwiek zafakturowana sprzedaż B2B.
"""

from collections import defaultdict
from dataclasses import dataclass, field

from sqlalchemy.orm import Session

from . import crud, schemas
from .calculations import DEFAULT_YEAR_SETTINGS
from .models import JobType, MonthlyB2BFees

YearMonth = tuple[int, int]


@dataclass
class MonthIncome:
    uop: float = 0.0
    b2b: float = 0.0
    vat_collected: float = 0.0
    by_job: dict[int, float] = field(default_factory=lambda: defaultdict(float))

    @property
    def gross(self) -> float:
        return self.uop + self.b2b + self.vat_collected


@dataclass
class Fees:
    zus: float = 0.0
    pit: float = 0.0
    vat: float = 0.0

    @property
    def total(self) -> float:
        return self.zus + self.pit + self.vat


def income_by_month(db: Session) -> tuple[dict[YearMonth, MonthIncome], dict]:
    """Przychody per (rok, miesiąc). Miesiąc pojawia się w wyniku, jeśli ma
    wpis UoP albo zafakturowany wpis B2B."""
    jobs = {j.id: j for j in crud.get_jobs(db)}
    vat_rates = {s.year: s.vat_rate for s in crud.list_year_settings(db)}
    default_vat_rate = DEFAULT_YEAR_SETTINGS["vat_rate"]

    totals: dict[YearMonth, MonthIncome] = defaultdict(MonthIncome)
    for e in crud.get_entries(db):
        job = jobs.get(e.job_id)
        if job is None:
            continue
        if job.type == JobType.UOP:
            month = totals[(e.year, e.month)]
            month.uop += e.net_revenue
        elif e.invoiced:
            month = totals[(e.year, e.month)]
            # Zwrot kosztów (refaktura) to wpływ na konto - liczy się do
            # przychodu i dochodu; nie wchodzi tylko do podpowiedzi ZUS/PIT.
            invoice_net = e.net_revenue + (e.expenses_refund or 0.0)
            month.b2b += invoice_net
            if job.vat_payer:
                month.vat_collected += invoice_net * vat_rates.get(e.year, default_vat_rate)
        else:
            continue
        month.by_job[job.id] += e.net_revenue + (e.expenses_refund or 0.0)

    return totals, jobs


def expenses_by_month(db: Session) -> dict[YearMonth, float]:
    """Suma wydatków per (rok, miesiąc), bez przelewów między własnymi kontami."""
    transfer_names = set(crud.get_transfer_category_names(db))
    totals: dict[YearMonth, float] = defaultdict(float)
    for e in crud.get_all_expenses(db):
        if e.name not in transfer_names:
            totals[(e.year, e.month)] += e.amount
    return totals


def applied_fees(fee: MonthlyB2BFees | None, income: MonthIncome | None) -> Fees:
    """Opłaty liczące się w danym miesiącu (zero, jeśli nie było faktury B2B)."""
    if fee is None or income is None or income.b2b <= 0:
        return Fees()
    return Fees(fee.zus_amount, fee.pit_amount, fee.vat_amount)


def _r(v: float) -> float:
    return round(v, 2)


def yearly_summary(db: Session) -> list[schemas.YearSummary]:
    income, jobs = income_by_month(db)
    fees = {(f.year, f.month): f for f in crud.get_all_b2b_fees(db)}
    expenses = expenses_by_month(db)

    expenses_by_year: dict[int, float] = defaultdict(float)
    for (year, _m), amount in expenses.items():
        expenses_by_year[year] += amount

    years = sorted({y for y, _ in income} | {y for y, _ in fees} | set(expenses_by_year))
    result = []
    for year in years:
        months = [m for m in range(1, 13) if (year, m) in income]
        uop = b2b = vat_collected = 0.0
        by_job: dict[int, float] = defaultdict(float)
        for m in months:
            mi = income[(year, m)]
            uop += mi.uop
            b2b += mi.b2b
            vat_collected += mi.vat_collected
            for job_id, amount in mi.by_job.items():
                by_job[job_id] += amount

        paid = Fees()
        unpaid = Fees()
        for m in range(1, 13):
            fee = fees.get((year, m))
            f = applied_fees(fee, income.get((year, m)))
            paid.zus += f.zus
            paid.pit += f.pit
            paid.vat += f.vat
            if fee is not None:
                unpaid.zus += 0.0 if fee.zus_paid else f.zus
                unpaid.pit += 0.0 if fee.pit_paid else f.pit
                unpaid.vat += 0.0 if fee.vat_paid else f.vat

        real_income = uop + b2b + vat_collected - paid.total
        result.append(
            schemas.YearSummary(
                year=year,
                total_real_income=_r(real_income),
                avg_monthly_income=_r(real_income / len(months)) if months else 0.0,
                months_with_data=len(months),
                total_uop=_r(uop),
                total_b2b_revenue=_r(b2b),
                total_zus=_r(paid.zus),
                total_pit=_r(paid.pit),
                total_vat=_r(paid.vat),
                unpaid_zus=_r(unpaid.zus),
                unpaid_pit=_r(unpaid.pit),
                unpaid_vat=_r(unpaid.vat),
                total_expenses=_r(expenses_by_year.get(year, 0.0)),
                by_job=[
                    schemas.JobYearBreakdown(
                        job_id=job_id,
                        job_name=jobs[job_id].name,
                        job_type=jobs[job_id].type,
                        total_real_income=total,
                    )
                    for job_id, total in by_job.items()
                ],
            )
        )
    return result


def monthly_series(db: Session) -> list[schemas.MonthPoint]:
    income, _jobs = income_by_month(db)
    fees = {(f.year, f.month): f for f in crud.get_all_b2b_fees(db)}
    expenses = expenses_by_month(db)

    points = []
    for key in sorted(set(income) | set(expenses)):
        mi = income.get(key, MonthIncome())
        f = applied_fees(fees.get(key), mi)
        year, month = key
        points.append(
            schemas.MonthPoint(
                year=year,
                month=month,
                total_real_income=_r(mi.gross - f.total),
                total_uop=_r(mi.uop),
                total_b2b_revenue=_r(mi.b2b),
                zus_amount=_r(f.zus),
                pit_amount=_r(f.pit),
                vat_amount=_r(f.vat),
                expenses_amount=_r(expenses.get(key, 0.0)),
            )
        )
    return points
