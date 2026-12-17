from datetime import date
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field

from .models import JobType, PitMode

Month = Annotated[int, Field(ge=1, le=12, description="Miesiąc 1-12")]


class YearMonth(BaseModel):
    year: int
    month: Month


class JobBase(BaseModel):
    name: str
    type: JobType
    default_hourly_rate: float | None = None
    fixed_monthly_net: float | None = None
    vat_payer: bool = False
    has_refunds: bool = False
    start_date: date
    end_date: date | None = None


class JobCreate(JobBase):
    pass


class JobUpdate(BaseModel):
    # Stawka/h nie jest tu edytowalna - zmienia się ją przez historię stawek
    # (/api/jobs/{id}/rates), żeby nie nadpisać faktycznych stawek z przeszłości.
    name: str | None = None
    type: JobType | None = None
    fixed_monthly_net: float | None = None
    vat_payer: bool | None = None
    has_refunds: bool | None = None
    start_date: date | None = None
    end_date: date | None = None


class JobRateOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    year: int
    month: int
    day: int
    hourly_rate: float


class JobRateSet(BaseModel):
    valid_from: date
    hourly_rate: float = Field(gt=0)


class RateChangeResult(BaseModel):
    updated: int
    skipped_invoiced: int


class JobOut(JobBase):
    model_config = ConfigDict(from_attributes=True)
    id: int
    rates: list[JobRateOut] = []


class EntryUpsert(BaseModel):
    job_id: int
    year: int
    month: Month
    hours: float | None = None
    hours_after: float | None = None
    expenses_refund: float | None = None
    hourly_rate: float | None = None
    net_revenue: float = 0.0
    invoiced: bool = False
    notes: str | None = None


class EntryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    job_id: int
    year: int
    month: int
    hours: float | None
    hours_after: float | None = None
    expenses_refund: float | None = None
    hourly_rate: float | None
    net_revenue: float
    invoiced: bool
    notes: str | None


class B2BFeesUpsert(BaseModel):
    year: int
    month: Month
    zus_amount: float = 0.0
    zus_paid: bool = False
    pit_amount: float = 0.0
    pit_paid: bool = False
    vat_amount: float = 0.0
    vat_paid: bool = False
    notes: str | None = None


class B2BFeesOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    year: int
    month: int
    zus_amount: float
    zus_paid: bool
    pit_amount: float
    pit_paid: bool
    vat_amount: float
    vat_paid: bool
    notes: str | None


class SuggestedFees(BaseModel):
    zus_amount: float
    pit_amount: float
    vat_amount: float


class YearSettingsOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    year: int
    zus_spoleczny_monthly: float
    zus_spoleczny_with_uop_monthly: float
    zus_zdrowotna_rate: float
    zus_zdrowotna_min: float
    pit_mode: PitMode
    pit_rate: float
    pit_fixed_amount: float
    vat_rate: float


class YearSettingsUpdate(BaseModel):
    zus_spoleczny_monthly: float
    zus_spoleczny_with_uop_monthly: float
    zus_zdrowotna_rate: float
    zus_zdrowotna_min: float
    pit_mode: PitMode
    pit_rate: float
    pit_fixed_amount: float
    vat_rate: float


class ExpenseCreate(BaseModel):
    year: int
    month: Month
    name: str
    amount: float = 0.0
    paid: bool = False
    notes: str | None = None


class ExpenseUpdate(BaseModel):
    name: str | None = None
    amount: float | None = None
    paid: bool | None = None
    notes: str | None = None


class ExpenseOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    year: int
    month: int
    name: str
    amount: float
    paid: bool
    notes: str | None


class TransferCategoryCreate(BaseModel):
    name: str


class EndExpense(YearMonth):
    name: str


class JobYearBreakdown(BaseModel):
    job_id: int
    job_name: str
    job_type: JobType
    total_real_income: float


class YearSummary(BaseModel):
    year: int
    total_real_income: float
    avg_monthly_income: float
    months_with_data: int
    total_uop: float
    total_b2b_revenue: float
    total_zus: float
    total_pit: float
    total_vat: float
    unpaid_zus: float
    unpaid_pit: float
    unpaid_vat: float
    total_expenses: float
    by_job: list[JobYearBreakdown]


class MonthPoint(BaseModel):
    year: int
    month: int
    total_real_income: float
    total_uop: float
    total_b2b_revenue: float
    zus_amount: float
    pit_amount: float
    vat_amount: float
    expenses_amount: float
