"""Test luồng quét mặt nhiều góc do server cấp chuỗi động tác."""
from datetime import datetime, timedelta
from io import BytesIO
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app import models  # noqa: F401
from app.core.config import settings
from app.core.dependencies import get_current_admin, get_current_user
from app.core.kyc_errors import KycBusinessError, kyc_business_error_handler
from app.db.session import Base, get_db
from app.models.kyc_session import KycSession, KycSessionFrame
from app.routers import kyc
from app.services import kyc_service
from app.services.kyc_cleanup import cleanup_expired_kyc
from app.services.kyc_file_store import LocalKycFileStore

CONSENT = {
    "consent_text": "Tôi đồng ý xử lý dữ liệu sinh trắc học để xác thực danh tính.",
    "consent_version": "2026-12-v2",
    "document_number": "001230000101",
    "full_name": "Nguyễn Văn B",
    "date_of_birth": "1990-01-01",
    "issued_date": "2020-01-01",
    "expiry_date": "2030-01-01",
    "gender": "nam",
    "address": "Đà Nẵng",
}


def image_bytes(width: int, height: int, stripe: int = -1) -> bytes:
    image = Image.new("RGB", (width, height), "white")
    if stripe >= 0:
        draw = ImageDraw.Draw(image)
        x = max(0, min(width - 1, stripe))
        draw.rectangle((x, 0, min(width, x + max(8, width // 10)), height), fill="black")
    output = BytesIO()
    image.save(output, format="JPEG")
    return output.getvalue()


@pytest.fixture()
def kyc_env(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "KYC_QR_CHECK_ENABLED", False)
    monkeypatch.setattr(settings, "KYC_FACE_PROVIDER", "mock")
    monkeypatch.setattr(settings, "KYC_MOCK_SCORE", 0.9)
    monkeypatch.setattr(settings, "KYC_MATCH_THRESHOLD", None)
    monkeypatch.setattr(settings, "KYC_LIVENESS_MODE", "guided")
    monkeypatch.setattr(
        kyc_service, "kyc_file_store", LocalKycFileStore(root=tmp_path / "private-kyc")
    )
    kyc.kyc_rate_limiter.reset()

    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    testing_session = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    Base.metadata.create_all(engine)

    app = FastAPI()
    app.add_exception_handler(KycBusinessError, kyc_business_error_handler)
    app.include_router(kyc.router, prefix="/api")
    app.include_router(kyc.admin_router, prefix="/api")

    def override_get_db():
        db = testing_session()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(
        id=1, role="customer"
    )
    app.dependency_overrides[get_current_admin] = lambda: SimpleNamespace(
        id=99, role="admin"
    )

    with TestClient(app) as client:
        yield client, testing_session, app

    app.dependency_overrides.clear()
    engine.dispose()


def create_guided(client) -> dict:
    created = client.post("/api/kyc/sessions", json=CONSENT)
    assert created.status_code == 201, created.text
    data = created.json()
    assert data["liveness_mode"] == "guided"
    assert data["liveness_steps"][0] == "CENTER"
    assert len(data["liveness_steps"]) in {3, 4}
    assert len(set(data["liveness_steps"])) == len(data["liveness_steps"])
    return data


def prepare_id(client, session_id: int) -> None:
    front = client.post(
        f"/api/kyc/sessions/{session_id}/images/front",
        files={"file": ("front.jpg", image_bytes(800, 500), "image/jpeg")},
    )
    assert front.status_code == 201, front.text
    back = client.post(
        f"/api/kyc/sessions/{session_id}/images/back",
        files={"file": ("back.jpg", image_bytes(800, 500), "image/jpeg")},
    )
    assert back.status_code == 201, back.text


def upload_frames(
    client,
    session_data: dict,
    *,
    steps=None,
    contents=None,
    timestamps=None,
):
    expected = session_data["liveness_steps"]
    selected_steps = list(steps or expected)
    selected_contents = list(
        contents or [image_bytes(720, 900, stripe=40 + i * 140) for i in range(len(expected))]
    )
    selected_times = list(timestamps or [1000 + i * 500 for i in range(len(expected))])
    files = [
        ("frames", (f"frame-{index}.jpg", content, "image/jpeg"))
        for index, content in enumerate(selected_contents)
    ]
    form = {
        "steps": selected_steps,
        "captured_at_ms": [str(value) for value in selected_times],
    }
    return client.post(
        f"/api/kyc/sessions/{session_data['session_id']}/liveness-frames",
        data=form,
        files=files,
    )


def test_session_exposes_guided_steps(kyc_env) -> None:
    client, _, _ = kyc_env
    data = create_guided(client)
    assert "CENTER" in data["liveness_steps"]


def test_active_session_can_be_resumed(kyc_env) -> None:
    client, _, _ = kyc_env
    created = create_guided(client)

    active = client.get("/api/kyc/sessions/active")
    assert active.status_code == 200, active.text
    body = active.json()
    assert body["session_id"] == created["session_id"]
    assert body["status"] == "CONSENTED"
    assert body["liveness_mode"] == "guided"
    assert body["liveness_steps"] == created["liveness_steps"]

    prepare_id(client, created["session_id"])
    resumed = client.get("/api/kyc/sessions/active")
    assert resumed.status_code == 200, resumed.text
    assert resumed.json()["status"] == "ID_UPLOADED"


def test_active_session_endpoint_returns_404_without_session(kyc_env) -> None:
    client, _, _ = kyc_env
    response = client.get("/api/kyc/sessions/active")
    assert response.status_code == 404
    assert response.json()["code"] == "KYC_SESSION_NOT_FOUND"


def test_expired_active_session_is_closed_and_can_be_recreated(kyc_env) -> None:
    client, testing_session, _ = kyc_env
    created = create_guided(client)

    db = testing_session()
    try:
        session = db.get(KycSession, created["session_id"])
        session.expires_at = datetime.now() - timedelta(minutes=1)
        db.commit()
    finally:
        db.close()

    expired = client.get("/api/kyc/sessions/active")
    assert expired.status_code == 400
    assert expired.json()["code"] == "KYC_SESSION_EXPIRED"

    recreated = client.post("/api/kyc/sessions", json=CONSENT)
    assert recreated.status_code == 201, recreated.text
    assert recreated.json()["session_id"] != created["session_id"]


def test_active_session_is_not_reusable_after_submit(kyc_env) -> None:
    client, _, _ = kyc_env
    created = create_guided(client)
    prepare_id(client, created["session_id"])
    uploaded = upload_frames(client, created)
    assert uploaded.status_code == 201, uploaded.text
    submitted = client.post(
        f"/api/kyc/sessions/{created['session_id']}/submit", json={}
    )
    assert submitted.status_code == 201, submitted.text

    active = client.get("/api/kyc/sessions/active")
    assert active.status_code == 409
    assert active.json()["code"] == "KYC_SESSION_USED"


def test_guided_frames_are_saved_and_admin_can_view(kyc_env) -> None:
    client, testing_session, _ = kyc_env
    data = create_guided(client)
    prepare_id(client, data["session_id"])

    uploaded = upload_frames(client, data)
    assert uploaded.status_code == 201, uploaded.text
    body = uploaded.json()
    assert body["status"] == "FACE_UPLOADED"
    assert body["frame_count"] == len(data["liveness_steps"])
    assert "mock_provider" in body["flags"]

    db = testing_session()
    try:
        frames = (
            db.query(KycSessionFrame)
            .filter(KycSessionFrame.session_id == data["session_id"])
            .order_by(KycSessionFrame.position.asc())
            .all()
        )
        assert len(frames) == len(data["liveness_steps"])
        assert [frame.step for frame in frames] == data["liveness_steps"]
        session = db.get(KycSession, data["session_id"])
        assert session.selfie_path == frames[0].path
    finally:
        db.close()

    listed = client.get(f"/api/admin/kyc/{data['session_id']}/frames")
    assert listed.status_code == 200
    assert len(listed.json()) == len(data["liveness_steps"])
    frame_id = listed.json()[0]["id"]
    image = client.get(f"/api/admin/kyc/{data['session_id']}/frames/{frame_id}")
    assert image.status_code == 200
    assert image.headers["cache-control"] == "no-store"
    assert image.content.startswith(b"\xff\xd8")


def test_wrong_or_missing_steps_are_rejected(kyc_env) -> None:
    client, _, _ = kyc_env
    data = create_guided(client)
    prepare_id(client, data["session_id"])

    if len(data["liveness_steps"]) >= 3:
        swapped = list(data["liveness_steps"])
        swapped[-1], swapped[-2] = swapped[-2], swapped[-1]
    else:
        swapped = list(reversed(data["liveness_steps"]))
    bad = upload_frames(client, data, steps=swapped)
    assert bad.status_code == 400
    assert bad.json()["code"] == "KYC_LIVENESS_INCOMPLETE"

    missing = client.post(
        f"/api/kyc/sessions/{data['session_id']}/liveness-frames",
        data=[("steps", step) for step in data["liveness_steps"]],
        files=[],
    )
    assert missing.status_code in {400, 422}


def test_duplicate_frames_are_flagged(kyc_env) -> None:
    client, _, _ = kyc_env
    data = create_guided(client)
    prepare_id(client, data["session_id"])

    repeated = image_bytes(720, 900, stripe=80)
    uploaded = upload_frames(
        client, data, contents=[repeated for _ in data["liveness_steps"]]
    )
    assert uploaded.status_code == 201, uploaded.text
    assert "frames_too_similar" in uploaded.json()["flags"]


def test_frames_must_be_tall_and_large_enough(kyc_env) -> None:
    client, _, _ = kyc_env
    data = create_guided(client)
    prepare_id(client, data["session_id"])

    small = upload_frames(
        client,
        data,
        contents=[image_bytes(480, 480) for _ in data["liveness_steps"]],
    )
    assert small.status_code == 400
    assert small.json()["code"] == "KYC_IMAGE_LOW_RESOLUTION"


def test_frames_must_have_minimum_gap(kyc_env) -> None:
    client, _, _ = kyc_env
    data = create_guided(client)
    prepare_id(client, data["session_id"])

    too_fast = upload_frames(
        client,
        data,
        timestamps=[1000 for _ in data["liveness_steps"]],
    )
    assert too_fast.status_code == 400
    assert too_fast.json()["code"] == "KYC_LIVENESS_INCOMPLETE"


def test_single_mode_rejects_guided_endpoint(kyc_env, monkeypatch) -> None:
    monkeypatch.setattr(settings, "KYC_LIVENESS_MODE", "single")
    client, _, _ = kyc_env
    created = client.post("/api/kyc/sessions", json=CONSENT)
    assert created.status_code == 201, created.text
    data = created.json()
    assert data["liveness_mode"] == "single"
    assert data["liveness_steps"] == []

    prepare_id(client, data["session_id"])
    rejected = client.post(
        f"/api/kyc/sessions/{data['session_id']}/liveness-frames",
        data={"steps": ["CENTER"], "captured_at_ms": ["1000"]},
        files=[("frames", ("frame.jpg", image_bytes(720, 900), "image/jpeg"))],
    )
    assert rejected.status_code == 409
    assert rejected.json()["code"] == "KYC_INVALID_TRANSITION"


def test_submit_flags_guided_liveness_skipped(kyc_env) -> None:
    client, _, _ = kyc_env
    data = create_guided(client)
    prepare_id(client, data["session_id"])

    selfie = client.post(
        f"/api/kyc/sessions/{data['session_id']}/images/selfie",
        data={"challenge": data["challenge"]},
        files={"file": ("selfie.jpg", image_bytes(700, 900), "image/jpeg")},
    )
    assert selfie.status_code == 201, selfie.text

    submitted = client.post(f"/api/kyc/sessions/{data['session_id']}/submit")
    assert submitted.status_code == 201, submitted.text
    flags = submitted.json()["flags"]
    assert "guided_liveness_skipped" in flags
    assert "liveness_steps_incomplete" in flags


def test_cleanup_removes_guided_frames(kyc_env) -> None:
    client, testing_session, _ = kyc_env
    data = create_guided(client)
    prepare_id(client, data["session_id"])
    uploaded = upload_frames(client, data)
    assert uploaded.status_code == 201, uploaded.text

    db = testing_session()
    try:
        frames = (
            db.query(KycSessionFrame)
            .filter(KycSessionFrame.session_id == data["session_id"])
            .all()
        )
        paths = [frame.path for frame in frames]
        cleanup_expired_kyc(
            db,
            now=datetime.now() + timedelta(days=31),
            store=kyc_service.kyc_file_store,
        )
        assert (
            db.query(KycSessionFrame)
            .filter(KycSessionFrame.session_id == data["session_id"])
            .count()
            == 0
        )
        for path in paths:
            assert not kyc_service.kyc_file_store.exists(path)
    finally:
        db.close()
