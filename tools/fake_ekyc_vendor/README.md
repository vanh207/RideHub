# Nhà cung cấp eKYC mô phỏng (MIỄN PHÍ)

Đây **không phải** dịch vụ nhận diện thật. Mọi kết quả là kịch bản cố định để test
hợp đồng và demo. Chỉ chạy trên `127.0.0.1`, không bao giờ public ra Internet.

## Chạy thật bằng uvicorn

```bash
cd tools/fake_ekyc_vendor
../../.venv/bin/python -m uvicorn app:app --host 127.0.0.1 --port 8791
```

Cấu hình (tùy chọn, giá trị mặc định đã đủ demo):

```bash
export FAKE_EKYC_API_KEY=fake-local-key   # khóa giả, KHÔNG dùng khóa thật
export FAKE_EKYC_DEV_MODE=true            # cho phép chọn kịch bản qua header
export FAKE_EKYC_SCENARIO=                # kịch bản mặc định nếu không gửi header
export FAKE_EKYC_SLOW_SECONDS=0.2         # độ trễ của kịch bản slow
export FAKE_EKYC_RETRY_AFTER_SECONDS=1    # Retry-After cho 429
```

RideHub trỏ tới bằng `KYC_FACE_PROVIDER=vendor_http` và
`KYC_VENDOR_BASE_URL=http://127.0.0.1:8791`, `KYC_VENDOR_API_KEY=fake-local-key`,
`KYC_VENDOR_ADAPTER=neutral_json`.

## Kịch bản

Gửi header `X-Fake-Scenario: <tên>` kèm `X-API-Key` (khớp biến môi trường):

| Nhóm so khớp | Nhóm liveness | Lỗi/đặc biệt |
|---|---|---|
| `match_high`, `match_low`, `no_face` | `liveness_pass`, `liveness_fail`, `liveness_unknown` | `slow`, `timeout`, `error_500`, `rate_limited`, `quota_exceeded`, `auth_error`, `malformed` |

Mọi phản hồi (kể cả lỗi) đều có `"simulated": true`. Admin phải hiển thị nhãn
**MÔ PHỎNG** để không nhầm điểm giả với kết quả thật.

Test chạy ASGI trong bộ nhớ, không mở cổng: `pytest tests/test_ekyc_fake_vendor.py`.
