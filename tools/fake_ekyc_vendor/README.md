# Nhà cung cấp eKYC mô phỏng (MIỄN PHÍ)

Đây **không phải** dịch vụ nhận diện thật. Mọi kết quả là kịch bản cố định để test
hợp đồng và demo `vendor_http`. Chỉ chạy trên `127.0.0.1`, không bao giờ public ra Internet.
Demo `local_ml` chạy trong tiến trình backend, không cần cổng 8791; xem Runbook trong `backend/README.md`.

## Chạy thật bằng uvicorn

Chạy từ **thư mục gốc repo**. Nếu đứng trong thư mục này và dùng `app:app`, Python import nhầm tệp `app.py` thay vì package `app.services` của backend.

```bash
.venv/bin/python -m uvicorn tools.fake_ekyc_vendor.app:app --host 127.0.0.1 --port 8791
curl -fsS -H 'X-API-Key: fake-local-key' http://127.0.0.1:8791/health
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

## Demo end-to-end qua giao diện

1. Terminal 1: từ root repo chạy uvicorn như trên. Kiểm tra nhanh: `curl -fsS -H 'X-API-Key: fake-local-key' http://127.0.0.1:8791/health` phải trả `"status":"ok"` và `"simulated":true`.
2. Terminal 2: trong `backend/.env` đặt `KYC_FACE_PROVIDER=vendor_http`, `KYC_VENDOR_BASE_URL=http://127.0.0.1:8791`, `KYC_VENDOR_API_KEY=fake-local-key`, `KYC_VENDOR_ADAPTER=neutral_json`; giữ `KYC_VENDOR_DATA_SHARING_CONFIRMED=false` vì đây là localhost. Restart backend sau khi sửa `.env`.
3. Mở `frontend/profile.html` → eKYC → đồng ý → upload 2 mặt CCCD → quay selfie đúng challenge → gửi. Không cần nhập điểm số; client gửi điểm cũng bị bỏ qua.
4. Đăng nhập admin → tab **Hồ sơ khách hàng**. Thấy nhãn **MÔ PHỎNG**, provider `fake-local`, trace_id và cờ `vendor_quality_*`. Bấm **Chạy lại so khớp eKYC** để thấy trace mới; trạng thái vẫn là `SUBMITTED`.
5. Bấm **Xem trạng thái provider eKYC** để xem adapter/circuit/metrics; khóa API không xuất hiện.
6. Để thử fallback: tắt fake vendor (`Ctrl + C`) rồi nộp hồ sơ khác. Admin thấy `vendor_unavailable`, điểm trống và hồ sơ vẫn chờ duyệt. Hoặc khởi động lại với `FAKE_EKYC_SCENARIO=timeout` để mô phỏng chậm/thử lại.

Không public cổng 8791 ra Internet và không dùng khóa thật ở đây. Khi có nhà cung cấp thật, viết lớp ánh xạ mới theo `backend/app/services/ekyc/adapters/TEMPLATE_vendor.py`; không sửa `kyc_service.py`.
