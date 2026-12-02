from datetime import datetime, timedelta

from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app import models  # noqa: F401 - register every ORM model
from app.core.config import settings
from app.crud.chat import _get_catalog_fallback_vehicles, search_vehicles_for_chat
from app.crud.vehicle import search_public_vehicles
from app.db.session import Base
from app.models.booking import Booking
from app.models.store import Store
from app.models.user import User
from app.models.vehicle import Vehicle
from app.models.vehicle_reservation import VehicleReservation
from app.models.vehicle_schedule import VehicleSchedule


def test_chat_catalog_fallback_redacts_plate_numbers() -> None:
    fallback = _get_catalog_fallback_vehicles(limit=5)

    assert fallback
    assert all(vehicle.plate_number == "" for vehicle in fallback)


def test_chat_and_public_search_share_booking_and_calendar_availability(
    monkeypatch,
) -> None:
    monkeypatch.setattr(settings, "BOOKING_BUFFER_MINUTES", 60)
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)

    now = datetime.now().replace(microsecond=0)
    start = now + timedelta(days=60)
    end = start + timedelta(hours=4)
    db = Session(engine)
    db.add_all(
        [
            User(id=9701, phone="0900009701", full_name="Store owner"),
            User(id=9702, phone="0900009702", full_name="Customer"),
            Store(
                id=9701,
                owner_user_id=9701,
                name="Parity store",
                address="Address",
                city="Hà Nội",
                business_license="PARITY-9701",
                status="APPROVED",
            ),
        ]
    )
    db.flush()

    statuses = {
        9701: "MAINTENANCE",  # No schedule record: current_status must not diverge.
        9702: "AVAILABLE",
        9703: "AVAILABLE",
        9704: "AVAILABLE",
        9705: "AVAILABLE",
        9706: "AVAILABLE",
        9707: "AVAILABLE",
        9708: "AVAILABLE",
    }
    db.add_all(
        [
            Vehicle(
                id=vehicle_id,
                store_id=9701,
                vehicle_type="MOTORBIKE",
                plate_number=f"PARITY-{vehicle_id}",
                brand="Honda",
                model=f"Test {vehicle_id}",
                seats=2,
                transmission_type="AUTOMATIC",
                fuel_type="ELECTRIC",
                price_per_day=150000,
                current_status=status,
                is_active=True,
            )
            for vehicle_id, status in statuses.items()
        ]
    )
    db.flush()

    def add_booking(vehicle_id: int, booking_status: str, booking_start: datetime, booking_end: datetime, hold_expiry=None):
        db.add(
            Booking(
                customer_id=9702,
                vehicle_id=vehicle_id,
                store_id=9701,
                start_time=booking_start,
                end_time=booking_end,
                status=booking_status,
                hold_expires_at=hold_expiry,
                rental_amount=100000,
                delivery_fee=0,
                deposit_amount=0,
                total_amount=100000,
            )
        )

    add_booking(9702, "CONFIRMED", start - timedelta(hours=1), end + timedelta(hours=1))
    add_booking(
        9703,
        "PENDING_PAYMENT",
        start - timedelta(hours=1),
        end + timedelta(hours=1),
        now - timedelta(minutes=1),
    )
    add_booking(
        9707,
        "CONFIRMED",
        start - timedelta(hours=3),
        start - timedelta(minutes=59),
    )
    add_booking(
        9708,
        "CONFIRMED",
        start - timedelta(hours=3),
        start - timedelta(minutes=60),
    )
    db.add_all(
        [
            VehicleReservation(
                vehicle_id=9704,
                customer_id=9702,
                start_time=start - timedelta(hours=1),
                end_time=end + timedelta(hours=1),
                expires_at=now + timedelta(minutes=30),
                status="ACTIVE",
            ),
            VehicleReservation(
                vehicle_id=9705,
                customer_id=9702,
                start_time=start - timedelta(hours=1),
                end_time=end + timedelta(hours=1),
                expires_at=now - timedelta(minutes=1),
                status="ACTIVE",
            ),
            VehicleSchedule(
                vehicle_id=9706,
                schedule_type="MAINTENANCE",
                start_time=start - timedelta(hours=1),
                end_time=end + timedelta(hours=1),
                status="ACTIVE",
            ),
        ]
    )
    db.commit()

    try:
        public_vehicles, _ = search_public_vehicles(
            db,
            start_time=start,
            end_time=end,
            now=now,
            page_size=20,
        )
        chat_vehicles = search_vehicles_for_chat(
            start_time=start,
            end_time=end,
            db=db,
            limit=20,
            now=now,
        )
        public_ids = {vehicle["id"] for vehicle in public_vehicles}
        chat_ids = {vehicle.id for vehicle in chat_vehicles}

        assert public_ids == {9701, 9703, 9705, 9708}
        assert chat_ids == public_ids
        assert all(vehicle.plate_number == "" for vehicle in chat_vehicles)
    finally:
        db.close()
        engine.dispose()
