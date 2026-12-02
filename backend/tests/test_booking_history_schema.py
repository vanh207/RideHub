import re
from pathlib import Path


BACKEND_ROOT = Path(__file__).resolve().parents[1]


def test_erd_migration_uses_the_booking_status_history_model_table() -> None:
    model = (BACKEND_ROOT / "app" / "models" / "booking.py").read_text(
        encoding="utf-8"
    )
    migration = (BACKEND_ROOT / "sql" / "erd_migration.sql").read_text(
        encoding="utf-8"
    )

    match = re.search(
        r'class BookingStatusHistory\(Base\):\s+__tablename__\s*=\s*"([^"]+)"',
        model,
    )
    assert match, "BookingStatusHistory must declare its ORM table"
    table_name = match.group(1)
    table_match = re.search(
        rf"CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+`?{re.escape(table_name)}`?\s*\((.*?)\);",
        migration,
        re.IGNORECASE | re.DOTALL,
    )
    assert table_match, f"erd_migration.sql must create the ORM table {table_name}"
    assert re.search(r"changed_by\s+VARCHAR\(30\)\s+NOT\s+NULL", table_match.group(1), re.I)
    assert re.search(r"changed_by_user_id\s+INT\s+NULL", table_match.group(1), re.I)

    legacy_table = re.search(
        r"CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+`?booking_status_histories`?\b",
        migration,
        re.IGNORECASE,
    )
    assert legacy_table is None, (
        "the unused plural table must not be created by fresh installs"
    )
    assert re.search(
        r"booking_status_histories tables are legacy; leave their data untouched",
        migration,
        re.IGNORECASE,
    )
