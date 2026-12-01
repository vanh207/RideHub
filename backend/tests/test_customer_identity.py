from datetime import datetime, timedelta
from decimal import Decimal
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.models  # noqa: F401
from app.db.session import Base, get_db
from app.core.dependencies import get_current_user
from app.crud.handover_protocol import create_handover_protocol
from app.main import app
from app.models.audit_log import AuditLog
from app.models.booking import Booking
from app.models.identity_document import IdentityDocument
from app.models.role import Role, UserRole
from app.models.store import Store, StoreStaff
from app.models.user import User
from app.models.vehicle import Vehicle
from app.schemas.handover import HandoverProtocolCreate
from app.services.customer_identity import get_approved_identity_document

NOW = datetime.now().replace(second=0, microsecond=0)
OWNER_ID = 1
STAFF_ID = 2
CUSTOMER_ID = 3
STRANGER_ID = 4

engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
TestSession = sessionmaker(autocommit=False, autoflush=False, bind=engine)


@pytest.fixture(scope="module", autouse=True)
def create_tables():
    Base.metadata.create_all(bind=engine)
    yield
    Base.metadata.drop_all(bind=engine)


@pytest.fixture()
def db():
    session = TestSession()
    try:
        _setup(session)
        yield session
    finally:
        session.close()


@pytest.fixture()
def client(db):
    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[get_current_user] = lambda: db.query(User).filter(User.id == STAFF_ID).first()
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


def _make_user(db, uid: int, email: str, role_code: str) -> User:
    user = db.query(User).filter(User.id == uid).first()
    if user is None:
        user = User(
            id=uid,
            email=email,
            full_name=f"User {role_code}",
            phone=f"090000000{uid}",
            status="active",
        )
        db.add(user)
        db.flush()

    role = db.query(Role).filter(Role.code == role_code.upper()).first()
    if role is None:
        role = Role(id=uid * 10, code=role_code.upper(), name=role_code)
        db.add(role)
        db.flush()
    if db.query(UserRole).filter(UserRole.user_id == uid, UserRole.role_id == role.id).first() is None:
        db.add(UserRole(user_id=uid, role_id=role.id))
        db.flush()
    return user


def _setup(db):
    owner = _make_user(db, OWNER_ID, "owner@test.com", "STORE_OWNER")
    staff = _make_user(db, STAFF_ID, "staff@test.com", "STORE_STAFF")
    customer = _make_user(db, CUSTOMER_ID, "customer@test.com", "CUSTOMER")
    _make_user(db, STRANGER_ID, "stranger@test.com", "CUSTOMER")

    store = db.query(Store).filter(Store.id == 1).first()
    if store is None:
        store = Store(
            id=1,
            owner_user_id=owner.id,
            name="GreenRide Q1",
            email="store@test.com",
            phone="0901111111",
            address="123 Test St",
            city="HCM",
            status="APPROVED",
        )
        db.add(store)
        db.flush()
    if db.query(StoreStaff).filter(StoreStaff.store_id == 1, StoreStaff.user_id == staff.id).first() is None:
        db.add(StoreStaff(store_id=1, user_id=staff.id, staff_role="STAFF", status="ACTIVE"))

    vehicle = db.query(Vehicle).filter(Vehicle.id == 1).first()
    if vehicle is None:
        vehicle = Vehicle(
            id=1,
            store_id=store.id,
            vehicle_type="CAR",
            plate_number="51A-123.45",
            brand="Toyota",
            model="Vios",
            price_per_day=Decimal("800000"),
            current_status="AVAILABLE",
        )
        db.add(vehicle)
        db.flush()
    if db.query(Booking).filter(Booking.id == 1).first() is None:
        db.add(
            Booking(
                id=1,
                customer_id=customer.id,
                vehicle_id=vehicle.id,
                store_id=store.id,
                start_time=NOW,
                end_time=NOW + timedelta(days=2),
                status="CONFIRMED",
                rental_amount=Decimal("1600000"),
                deposit_amount=Decimal("2000000"),
                total_amount=Decimal("1600000"),
            )
        )
    document = db.query(IdentityDocument).filter(IdentityDocument.user_id == customer.id).first()
    if document is None:
        db.add(
            IdentityDocument(
                user_id=customer.id,
                document_type="CCCD",
                document_number="079200012345",
                status="approved",
                verified_at=NOW,
            )
        )
    else:
        document.status = "approved"
        document.document_number = "079200012345"
    db.commit()


def test_endpoint_returns_full_number_only_to_operator_and_audits_without_number(client, db):
    response = client.get("/api/bookings/1/customer-identity")
    assert response.status_code == 200
    data = response.json()
    assert data["booking_id"] == 1
    assert data["customer_id"] == CUSTOMER_ID
    assert data["document_number"] == "079200012345"
    assert data["kyc_status"] == "approved"

    log = (
        db.query(AuditLog)
        .filter(AuditLog.action == "CUSTOMER_IDENTITY_VIEW")
        .order_by(AuditLog.id.desc())
        .first()
    )
    assert log.user_id == STAFF_ID
    assert log.resource_id == "1"
    assert log.status_code == 200
    assert "079200012345" not in (log.description or "")
    assert "079200012345" not in (log.response_summary or "")


def test_endpoint_rejects_customer(db):
    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(
        id=CUSTOMER_ID, role="customer", email="customer@test.com"
    )
    try:
        with TestClient(app) as client:
            response = client.get("/api/bookings/1/customer-identity")
        assert response.status_code == 403
    finally:
        app.dependency_overrides.clear()


def test_endpoint_rejects_booking_without_approved_identity(db):
    document = db.query(IdentityDocument).filter(IdentityDocument.user_id == CUSTOMER_ID).first()
    document.status = "pending"
    db.commit()

    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[get_current_user] = lambda: db.query(User).filter(User.id == STAFF_ID).first()
    try:
        with TestClient(app) as client:
            response = client.get("/api/bookings/1/customer-identity")
        assert response.status_code == 404
    finally:
        app.dependency_overrides.clear()


def test_checkout_uses_verified_identity_instead_of_payload(db):
    staff = db.query(User).filter(User.id == STAFF_ID).first()
    payload = HandoverProtocolCreate(
        protocol_code="BB-OUT-IDENTITY",
        booking_id=1,
        handover_location="Cửa hàng Q1",
        vehicle_name="Toyota Vios",
        license_plate="51A-123.45",
        odo_checkout=10000,
        free_km_limit=50,
        customer_cccd="000000000000",
        deposit_original=Decimal("2000000"),
    )

    protocol = create_handover_protocol(payload, staff, db)
    assert protocol.customer_cccd == "079200012345"
    assert get_approved_identity_document(db, CUSTOMER_ID).document_number == "079200012345"
