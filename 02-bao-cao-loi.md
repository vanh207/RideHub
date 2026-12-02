# 02 — Báo cáo kiểm tra và nghiệm thu RideHub

## Phạm vi

Tổng hợp các sửa lỗi baseline, kiểm toán hồi quy/merge, tích hợp API xe và chuyến thuê, cấu hình production, migration và quét mặt. Không đọc hoặc thay đổi `.env`, không truy cập database production, và không ghi nhận kết quả thiết bị/pháp lý chưa được xác minh.

## Phát hiện và xử lý

| Nhóm | Mức | Nguyên nhân gốc và xử lý | Bằng chứng |
|---|---|---|---|
| Store orders / eKYC | High | Frontend gọi sai hợp đồng API và không ánh xạ trạng thái/che giấy tờ đúng. Khôi phục endpoint cửa hàng, Authorization và ánh xạ eKYC theo response thực. | `store-orders-endpoints.test.mjs`, `store-orders-logic.test.mjs` |
| Phí và avatar | Medium | Dashboard dùng 10% cố định; avatar base64/blob cũ còn trong storage. Dùng policy phí backend và xóa ảnh legacy, chỉ giữ object URL trong phiên. | `handover-fee-policy.test.mjs`, `avatar-no-base64.test.mjs` |
| Xe và chuyến thuê | High | Tìm xe, chi tiết và lịch sử chuyến còn lệ thuộc dữ liệu mẫu/localStorage; khả dụng dựa trên trạng thái hiện tại thay vì khoảng thuê. Dùng API backend, kiểm tra availability theo thời gian thuê; dữ liệu mẫu chỉ bật rõ bằng `?demo=1`. | `live-api-data.test.mjs`, `booking-availability.test.mjs`, `test_public_vehicle_search.py`, `test_booking_me_response.py` |
| Booking/payment/chat | High | Thiếu đồng bộ availability giữa chatbot và tìm kiếm; response chatbot có thể lộ biển số; API payment không khóa quyền sở hữu; fallback RAG bỏ câu trả lời thuần. Đã dùng logic availability chung, ẩn biển số, giới hạn payment theo owner và giữ fallback hợp lệ. | `test_chat_vehicle_availability_parity.py`, `test_payment_status_requires_login_and_booking_ownership`, `test_03_ai_service_integration_fallback` |
| Auth/API contract | Medium | Session chat chưa buộc UUIDv4; alias login bị lặp trong OpenAPI; frontend cần đồng bộ response và xử lý lỗi. Đã kiểm tra UUIDv4, giữ alias tương thích nhưng chỉ công bố route chuẩn, chuẩn hóa và escape dữ liệu API. | `test_12_session_id_uuid_validation_blocks_predictable_id`, `test_13_api_router_endpoints_validation_and_flow`, `live-api-data.test.mjs` |
| Config/test portability | Medium | `KYC_MATCH_THRESHOLD` rỗng làm pytest lỗi thu thập; test permission POSIX không tương thích Windows; test cấu hình bị ảnh hưởng bởi `.env`. Chuỗi rỗng được coi là chưa cấu hình, fixture cô lập env và assertion quyền theo nền tảng. | `test_kyc_config.py`, `test_kyc_file_store.py` |
| Booking migration | Medium | SQL tạo `booking_status_histories` nhưng ORM dùng `booking_status_history`. Đồng bộ tên/cột/index với model và giữ bảng legacy nguyên trạng; không tự chép hoặc xóa dữ liệu. | `test_booking_history_schema.py`; chưa chạy trên database triển khai |
| Production secrets | High | Secret sinh ngẫu nhiên theo tiến trình không ổn định qua restart/worker. `APP_ENV=production` nay từ chối khởi động nếu JWT/payment secret còn là giá trị ephemeral; dev vẫn dùng được và log không chứa secret. | `test_security_controls.py` |
| CI | Medium | Chưa có kiểm tra tự động trên pull request/push. Thêm GitHub Actions giới hạn `contents: read`, chạy compile/pytest và kiểm tra/test Node; không phụ thuộc MySQL. | `.github/workflows/ci.yml`; cần xác nhận run trên GitHub sau push |
| Phát hiện merge ghi đè | Medium | Thiếu cách rà soát thay đổi bị commit sau ghi đè. Thêm detector chỉ đọc Git, có ngưỡng 30% và danh sách phát hiện đã review. | Detector rà 30 commit, 131 cặp commit-file; 9 đã review, 0 chưa giải quyết |
| Guided face scan | S2/S3/S4 | Thiếu phân loại chất lượng/nhiều mặt, ổn định màu, cleanup camera, hỗ trợ trợ năng và tài liệu/quy trình riêng tư. Đã bổ sung kiểm tra landmark giả, cleanup, fallback, trang dev, ADR và ma trận. Ngưỡng có cấu hình được kiểm tra hợp lệ. | `face-guided-scan.test.mjs`, `kyc-local-storage.test.mjs`; test trang dev |
| Quét mặt / riêng tư | S2 | Ảnh eKYC có thể nằm trong localStorage và phạm vi xử lý không được nêu rõ. Đã dọn dữ liệu ảnh legacy; tài liệu nêu rõ video xử lý client-side, chỉ ảnh JPEG đã chụp gửi backend, consent `2026-12-v3`. | `kyc-local-storage.test.mjs`, ADR và chính sách KYC |

## Kiểm chứng

- Backend: chạy trực tiếp `backend/.venv/Scripts/python.exe -m pytest -q` — **504 passed, 62 skipped, 0 failed**; `compileall` thành công. Có 73 cảnh báo deprecation hiện hữu.
- Frontend: `node --test frontend/tests` — **51 passed, 0 failed**.
- Merge detector: **30 commit, 131 cặp commit-file, 9 review, 0 phát hiện chưa giải quyết**.
- MediaPipe `1.2.3` và model đã tải vào thư mục bị `.gitignore`; SHA-256 khớp giá trị ghim. Script tải kiểm tra hash cả package và model.
- `git diff --check` thành công. Repository không có `package.json` hoặc frontend build script chuẩn; không có lệnh build frontend hiện hữu.

## Giới hạn chưa nghiệm thu

- **Thiết bị thật:** chưa thử trên điện thoại/webcam vật lý. `docs/kyc/face-scan-device-test-matrix.md` giữ trống cột kết quả cho tới khi người kiểm thử ghi nhận model thiết bị, OS/browser, FPS và kết quả.
- **Database migration:** chưa kiểm tra bảng/dữ liệu thực tế và chưa chạy migration trên DB; thay đổi chỉ bảo toàn bảng plural cũ.
- **Pháp lý:** thời hạn lưu 30 ngày cho ảnh mặt và 180 ngày cho giấy tờ là giả định kỹ thuật, chưa được pháp chế duyệt.
- **Credential rotation:** không truy cập hay xoay credential runtime; quản trị viên cần rà soát lịch sử/artefact và xoay khóa theo quy trình nội bộ.
- **CI từ xa:** workflow đã thêm; cần kiểm tra trạng thái GitHub Actions sau khi push.
