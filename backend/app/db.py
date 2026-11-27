from collections.abc import Iterator

from sqlalchemy import create_engine, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import get_settings

engine = create_engine(get_settings().database_url, pool_pre_ping=True)
SessionLocal = sessionmaker(bind=engine, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


def get_db() -> Iterator[Session]:
    with SessionLocal() as session:
        yield session


def db_status() -> dict:
    """Report whether the database and PostGIS are reachable. Never raises."""
    try:
        with engine.connect() as conn:
            postgis = conn.execute(text("SELECT postgis_lib_version()")).scalar()
        return {"ok": True, "postgis": postgis}
    except Exception as exc:  # noqa: BLE001 - health must not crash
        return {"ok": False, "error": type(exc).__name__, "detail": str(exc).splitlines()[0]}


# Columns added after the first release. create_all() never alters existing tables, so these
# are added in place (idempotent). Replace with a migration tool once the schema settles.
ADDED_COLUMNS = [
    ("app_user", "firebase_uid", "VARCHAR(128) UNIQUE"),
    ("app_user", "is_demo", "BOOLEAN NOT NULL DEFAULT FALSE"),
    ("report", "citizen_uid", "VARCHAR(128)"),
    ("report", "evidence", "JSON"),
    ("report", "appeal", "JSON"),
    ("report", "location_source", "VARCHAR(10) NOT NULL DEFAULT 'gps'"),
]


def init_schema() -> None:
    """Create tables, then add any columns introduced since the tables were created."""
    from app import models  # noqa: F401 - registers tables on Base

    with engine.begin() as conn:  # a fresh database (e.g. Cloud SQL) needs PostGIS before the tables
        conn.execute(text("CREATE EXTENSION IF NOT EXISTS postgis"))
    Base.metadata.create_all(engine)
    with engine.begin() as conn:
        for table, column, ddl in ADDED_COLUMNS:
            conn.execute(text(f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS {column} {ddl}"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_report_citizen_uid ON report (citizen_uid)"))
