"""Kiểm tra phản hồi GET /api/bookings/me sau khi sửa trường xe."""
from __future__ import annotations

from datetime import datetime, timedelta
from decimal import Decimal
from types import SimpleNamespace

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.dependencies import get_current_user
from app.crud.booking_cancellation import BookingNotFoundError as BookingCancelNotFoundError
from app.db.session import Base, get_db
from app.models import booking as booking_models  # noqa: F401
from app.models import user as user_models  # noqa: F401
from app.models.booking import Booking
from app.models.feedback import Review
from app.models.store import Store
from app.models.user import User
from app.models.vehicle import Vehicle
from app.routers import bookings as bookings_module
from app.routers.bookings import router as bookings_router
from app.schemas.booking import BookingCancelRequest


def _seed(db) -> None:
    now = datetime.now()
    owner = User(id=8201, phone="8201", full_name="Chủ cửa hàng", status="active")
    customer = User(id=8202, phone="8202", full_name="Khách hàng", status="active")
    other = User(id=8203, phone="8203", full_name="Khách khác", status="active")
    store = Store(
        id=8300,
        owner_user_id=owner.id,
        name="Cửa hàng kiểm tra",
        address="1 Test",
        city="Hà Nội",
        email="store@example.test",
        business_license="LIC-TEST",
        status="APPROVED",
    )
    vehicle = Vehicle(
        id=8301,
        store_id=store.id,
        vehicle_type="CAR",
        plate_number="51A-123.45",
        brand="VinFast",
        model="Feliz S",
        transmission_type="AUTOMATIC",
        fuel_type="ELECTRIC",
        seats=4,
        price_per_day=Decimal("1000000"),
    )
    db.add_all([owner, customer, other, store, vehicle])
    db.flush()
    db.add_all(
        [
            Booking(
                id=8401,
                customer_id=customer.id,
                vehicle_id=vehicle.id,
                store_id=store.id,
                start_time=now + timedelta(days=2),
                end_time=now + timedelta(days=3),
                status="DEPOSIT_PAID",
                rental_amount=Decimal("1000000"),
                delivery_fee=Decimal("0"),
                deposit_amount=Decimal("200000"),
                total_amount=Decimal("1000000"),
            ),
            Booking(
                id=8402,
                customer_id=other.id,
                vehicle_id=vehicle.id,
                store_id=store.id,
                start_time=now + timedelta(days=4),
                end_time=now + timedelta(days=5),
                status="DEPOSIT_PAID",
                rental_amount=Decimal("1000000"),
                delivery_fee=Decimal("0"),
                deposit_amount=Decimal("200000"),
                total_amount=Decimal("1000000"),
            ),
            Booking(
                id=8403,
                customer_id=customer.id,
                vehicle_id=9999,
                store_id=store.id,
                start_time=now + timedelta(days=6),
                end_time=now + timedelta(days=7),
                status="PENDING_PAYMENT",
                rental_amount=Decimal("800000"),
                delivery_fee=Decimal("0"),
                deposit_amount=Decimal("160000"),
                total_amount=Decimal("800000"),
            ),
        ]
    )
    db.add(
        Review(
            id=8501,
            booking_id=8401,
            reviewer_id=customer.id,
            rating=5,
            comment="Chuyến đi tốt",
        )
    )
    db.commit()


@pytest.fixture()
def make_client():
    clients = []

    def _make(user_id: int = 8202, *, authenticated: bool = True):
        engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        testing_session = sessionmaker(bind=engine, autoflush=False, autocommit=False)
        Base.metadata.create_all(bind=engine)
        db = testing_session()
        _seed(db)
        db.close()

        test_app = FastAPI()
        test_app.include_router(bookings_router, prefix="/api")

        def override_get_db():
            session = testing_session()
            try:
                yield session
            finally:
                session.close()

        test_app.dependency_overrides[get_db] = override_get_db
        if authenticated:
            test_app.dependency_overrides[get_current_user] = lambda: User(
                id=user_id, status="active"
            )

        clients.append((test_app, engine))
        return TestClient(test_app)

    yield _make
    for test_app, engine in clients:
        test_app.dependency_overrides.clear()
        engine.dispose()


def test_me_returns_vehicle_fields_and_hides_other_customer(make_client):
    """Trả đúng tên xe/biển số và không lộ đơn của khách khác."""
    client = make_client(8202)

    response = client.get("/api/bookings/me")

    assert response.status_code == 200
    data = response.json()
    assert data["total"] == 2
    items = {item["id"]: item for item in data["items"]}
    assert 8402 not in items
    assert items[8401]["vehicle_name"] == "VinFast Feliz S"
    assert items[8401]["vehicle_type"] == "CAR"
    assert items[8401]["vehicle_specs"] == "AUTOMATIC · ELECTRIC · 4 chỗ"
    assert items[8401]["reviewed"] is True
    assert items[8401]["license_plate"] == "51A-123.45"
    assert items[8403]["vehicle_name"] == "Xe #9999"
    assert items[8403]["reviewed"] is False
    assert items[8403]["license_plate"] == ""


def test_me_returns_empty_list_for_customer_without_bookings(make_client):
    """Khách chưa có đơn nhận danh sách rỗng thay vì lỗi."""
    client = make_client(8299)

    response = client.get("/api/bookings/me")

    assert response.status_code == 200
    assert response.json() == {"success": True, "total": 0, "items": []}


def test_me_requires_authentication(make_client):
    """Yêu cầu đăng nhập trước khi xem danh sách đơn."""
    client = make_client(authenticated=False)

    response = client.get("/api/bookings/me")

    assert response.status_code == 401


def test_cancel_missing_booking_returns_not_found(monkeypatch):
    def raise_not_found(*args, **kwargs):
        raise BookingCancelNotFoundError("Booking not found")

    monkeypatch.setattr(bookings_module, "cancel_booking", raise_not_found)
    with pytest.raises(HTTPException) as exc_info:
        bookings_module.cancel_booking_endpoint(
            booking_id=9999,
            payload=BookingCancelRequest(reason="Hủy đơn"),
            db=None,
            current_user=SimpleNamespace(id=8202, role="customer"),
        )

    assert exc_info.value.status_code == 404
