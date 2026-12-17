import os

from sqlalchemy import create_engine
from sqlalchemy.engine import Connection
from sqlalchemy.orm import declarative_base, sessionmaker

DATA_DIR = os.environ.get("INCOME2_DATA_DIR", "./data")
os.makedirs(DATA_DIR, exist_ok=True)
DATABASE_URL = f"sqlite:///{DATA_DIR}/income.db"

engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False})
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


# ---------- Migracje ----------

def _columns(conn: Connection, table: str) -> list[str]:
    return [row[1] for row in conn.exec_driver_sql(f"PRAGMA table_info({table})").fetchall()]


def _add_column(conn: Connection, table: str, cols: list[str], name: str, ddl: str) -> None:
    if name not in cols:
        conn.exec_driver_sql(f"ALTER TABLE {table} ADD COLUMN {name} {ddl}")


def _drop_column(conn: Connection, table: str, cols: list[str], name: str) -> None:
    if name in cols:
        conn.exec_driver_sql(f"ALTER TABLE {table} DROP COLUMN {name}")


_LEGACY_FEE_COLUMNS = ("zus_amount", "zus_paid", "pit_amount", "pit_paid", "vat_amount", "vat_paid")


def _migrate_per_job_fees(conn: Connection) -> None:
    """Stare opłaty ZUS/PIT/VAT trzymane były per-praca; jednorazowo zsumuj je
    do wspólnej tabeli monthly_b2b_fees (per miesiąc), a potem usuń stare
    kolumny - jako NOT NULL bez wartości domyślnej blokowały INSERT nowych
    wierszy (np. nowy rok)."""
    rows = conn.exec_driver_sql(
        """
        SELECT me.year, me.month,
               SUM(me.zus_amount), SUM(me.pit_amount), SUM(me.vat_amount),
               MIN(me.zus_paid), MIN(me.pit_paid), MIN(me.vat_paid)
        FROM monthly_entries me
        JOIN jobs j ON j.id = me.job_id
        WHERE j.type = 'B2B'
        GROUP BY me.year, me.month
        """
    ).fetchall()
    for year, month, zus, pit, vat, zus_paid, pit_paid, vat_paid in rows:
        exists = conn.exec_driver_sql(
            "SELECT 1 FROM monthly_b2b_fees WHERE year=? AND month=?", (year, month)
        ).fetchone()
        if exists:
            continue
        conn.exec_driver_sql(
            """
            INSERT INTO monthly_b2b_fees
                (year, month, zus_amount, zus_paid, pit_amount, pit_paid, vat_amount, vat_paid)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (year, month, zus or 0.0, bool(zus_paid), pit or 0.0, bool(pit_paid), vat or 0.0, bool(vat_paid)),
        )
    for col in _LEGACY_FEE_COLUMNS:
        conn.exec_driver_sql(f"ALTER TABLE monthly_entries DROP COLUMN {col}")


def _derive_job_rates(conn: Connection) -> None:
    """Jednorazowo odtwarza historię stawek z istniejących danych - NIE zmienia
    żadnych wpisów. Dla każdej pracy B2B: każda zmiana stawki we wpisach
    (chronologicznie) to nowa pozycja historii; jeśli wpisy nie mają stawek,
    a praca ma stawkę domyślną - jedna pozycja od miesiąca rozpoczęcia pracy.
    Gdy stawka domyślna różni się od ostatniej ze wpisów (np. ustawiona na
    przyszłość) - dochodzi pozycja od miesiąca po ostatnim wpisie."""
    jobs = conn.exec_driver_sql(
        "SELECT id, default_hourly_rate, start_date FROM jobs WHERE type = 'B2B'"
    ).fetchall()
    for job_id, default_rate, start_date in jobs:
        rows = conn.exec_driver_sql(
            "SELECT year, month, hourly_rate FROM monthly_entries WHERE job_id = ? ORDER BY year, month",
            (job_id,),
        ).fetchall()
        changes: list[tuple[int, int, float]] = []
        for year, month, rate in rows:
            if rate is not None and (not changes or changes[-1][2] != rate):
                changes.append((year, month, rate))
        if default_rate is not None:
            if not changes:
                start_year, start_month = (int(x) for x in str(start_date).split("-")[:2])
                changes.append((start_year, start_month, default_rate))
            elif changes[-1][2] != default_rate:
                last_year, last_month = rows[-1][0], rows[-1][1]
                nxt = (last_year + 1, 1) if last_month == 12 else (last_year, last_month + 1)
                changes.append((*nxt, default_rate))
        for year, month, rate in changes:
            conn.exec_driver_sql(
                "INSERT OR IGNORE INTO job_rates (job_id, year, month, hourly_rate) VALUES (?, ?, ?, ?)",
                (job_id, year, month, rate),
            )


def run_migrations():
    """Lekka, idempotentna migracja schematu (bez Alembica - projekt jednoosobowy,
    SQLite). Wywoływana po Base.metadata.create_all()."""
    with engine.begin() as conn:
        entry_cols = _columns(conn, "monthly_entries")
        _add_column(conn, "monthly_entries", entry_cols, "invoiced", "BOOLEAN NOT NULL DEFAULT 1")
        # Godziny po zmianie stawki w trakcie miesiąca (część `hours` liczona nową stawką).
        _add_column(conn, "monthly_entries", entry_cols, "hours_after", "REAL")
        # Zwrot kosztów (refaktura, np. wyjazdy) - na fakturze z VAT, ale nie dochód.
        _add_column(conn, "monthly_entries", entry_cols, "expenses_refund", "REAL")
        if "zus_amount" in entry_cols:
            _migrate_per_job_fees(conn)

        jobs_cols = _columns(conn, "jobs")
        _add_column(conn, "jobs", jobs_cols, "fixed_monthly_net", "REAL")
        _add_column(conn, "jobs", jobs_cols, "has_refunds", "BOOLEAN NOT NULL DEFAULT 0")
        # Przychód liczy się zawsze do miesiąca pracy/faktury - termin
        # płatności klienta przestał być potrzebny.
        _drop_column(conn, "jobs", jobs_cols, "payment_term_months")

        settings_cols = _columns(conn, "year_settings")
        _add_column(conn, "year_settings", settings_cols, "zus_spoleczny_with_uop_monthly", "REAL NOT NULL DEFAULT 0.0")
        _add_column(conn, "year_settings", settings_cols, "pit_mode", "TEXT NOT NULL DEFAULT 'percent'")
        _add_column(conn, "year_settings", settings_cols, "pit_fixed_amount", "REAL NOT NULL DEFAULT 0.0")

        # Wykluczanie z sum przeniesione na globalną listę nazw-przelewów
        # (ExpenseTransferCategory) - stara kolumna per wpis jest zbędna.
        _drop_column(conn, "expenses", _columns(conn, "expenses"), "excluded_from_total")

        _add_column(conn, "job_rates", _columns(conn, "job_rates"), "day", "INTEGER NOT NULL DEFAULT 1")

        # Wersjonowane, jednorazowe kroki danych (PRAGMA user_version).
        version = conn.exec_driver_sql("PRAGMA user_version").scalar()
        if version < 1:
            _derive_job_rates(conn)
            conn.exec_driver_sql("PRAGMA user_version = 1")
