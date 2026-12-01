from pathlib import Path

MIGRATIONS = Path(__file__).resolve().parents[1] / "sql" / "migrations"
FORWARD = MIGRATIONS / "FIXNEXT_normalize_booked_status.sql"
ROLLBACK = MIGRATIONS / "FIXNEXT_rollback_normalize_booked_status.sql"
BACKUP_TABLE = "bookings_booked_backup_20261201"


def test_booked_migration_backs_up_before_update() -> None:
    sql = FORWARD.read_text(encoding="utf-8").lower()
    backup_pos = sql.index(f"create table if not exists {BACKUP_TABLE}")
    insert_pos = sql.index(f"insert ignore into {BACKUP_TABLE}")
    update_pos = sql.index("update bookings")

    assert backup_pos < insert_pos < update_pos
    assert "like bookings" in sql
    assert "where status = 'booked'" in sql


def test_booked_migration_maps_legacy_status_without_mysql_upsert() -> None:
    sql = FORWARD.read_text(encoding="utf-8").lower()

    assert "set status = 'deposit_paid'" in sql
    assert "where status = 'booked'" in sql
    assert "on conflict" not in sql
    assert "on duplicate key" not in sql


def test_booked_rollback_restores_only_migrated_rows() -> None:
    sql = ROLLBACK.read_text(encoding="utf-8").lower()

    assert f"join {BACKUP_TABLE}" in sql
    assert "set b.status = bk.status" in sql
    assert "b.status = 'deposit_paid'" in sql
    assert "bk.status = 'booked'" in sql
