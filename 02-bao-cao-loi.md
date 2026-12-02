# Báo cáo kiểm tra hồi quy quét mặt — Giai đoạn 11B

## Phát hiện và xử lý

| Mã | Mức độ | Vị trí | Phát hiện / bằng chứng | Xử lý |
|---|---|---|---|---|
| 11B-01 | S2 | `frontend/js/kyc/face-pose.mjs`, `face-scanner.mjs` | Luồng chỉ dùng landmark khuôn mặt đầu tiên; không phân loại nhiều mặt, ánh sáng, kích thước hoặc khuôn mặt sát/ra ngoài khung. | Đã thêm phân loại `multiple_faces`, `too_dark`, `too_bright`, `face_too_small`, `face_too_large`, `out_of_frame`; kiểm tra trên landmark giả trong `face-guided-scan.test.mjs`. |
| 11B-02 | S2 | `frontend/js/kyc/face-scanner.mjs`, `face-scan-ui.mjs` | Trạng thái màu đổi ngay theo từng frame; dừng khi camera/model còn đang khởi tạo có thể bỏ sót controller mới. | Đã ổn định trạng thái qua 5 frame, phân màu theo nhóm, dừng mọi track/RAF/model và chặn race khởi tạo; có test lỗi, `stop()` và hủy khi đang khởi tạo. Chuỗi nhiễu seed cố định 30 frame tạo **1 lần đổi trạng thái/màu**. |
| 11B-03 | S2 | `frontend/profile.html`, `frontend/js/auth-rbac.js` | Ảnh eKYC được chuyển thành data URL và lưu vào tài khoản/hàng chờ `localStorage`, trái với nội dung quyền riêng tư. | Đã bỏ lưu ảnh mới; sanitizer xóa data URL/blob cũ khỏi account, current user và hàng chờ duyệt. `kyc-local-storage.test.mjs` kiểm tra hành vi làm sạch. |
| 11B-04 | S3 | `frontend/profile.html` | Prompt/canvas thiếu hỗ trợ trợ năng; hủy và cách chụp thường không luôn hiện; lỗi model không lộ lựa chọn thay thế. | Prompt/progress dùng `aria-live`; canvas được đánh dấu trang trí vì trạng thái có chữ; nút Hủy và Dùng cách chụp thường luôn hiện. Nếu model lỗi ở phiên guided, có thể chụp thủ công đủ từng bước server yêu cầu; cách này không kiểm tra pose tự động. |
| 11B-05 | S4 | `frontend/js/kyc/face-pose.mjs` | Các ngưỡng pose/chất lượng trước đây cố định trong mã. | Đã cho phép cấu hình qua `window.RIDEHUB_FACE_SCAN_THRESHOLDS`, kiểm tra key/miền giá trị và từ chối cấu hình sai; có test thay ngưỡng. |
| 11B-06 | S3 | `frontend/pages/test-kyc-face.html`, `docs/kyc/face-scan-device-test-matrix.md`, `docs/kyc/adr-0003-guided-liveness-client-side.md` | Thiếu trang thử thiết bị, ma trận kết quả và ADR. | Đã thêm; trang thử chỉ tải model/WASM tĩnh cùng origin, không gọi API hoặc upload; không có liên kết từ giao diện người dùng. Ma trận để trống cột kết quả thực tế. |
| 11B-07 | S2 | `frontend/profile.html`, `backend/app/core/config.py`, `.env.example`, tài liệu KYC | Mô tả chưa nói rõ video chỉ xử lý trên trình duyệt, khung JPEG mới được gửi; phiên bản đồng ý cũ không mô tả phạm vi mới. | Đã đồng bộ consent `2026-12-v3` và runbook/chính sách/ADR: không upload video, lưu ảnh mặt mặc định 30 ngày từ khi phiên hết hạn, giấy tờ 180 ngày từ ngày tạo; các thời hạn vẫn **chưa được review pháp lý**. |

### Diễn giải trạng thái màu

- Xanh: `satisfied`, `complete`.
- Cam: `not_enough`, `wrong_direction`, `tilted`, `not_centered`; cùng màu nhưng hướng dẫn chữ phân biệt sai hướng với chưa đủ góc.
- Đỏ: `no_face`, nhiều mặt và các lỗi chất lượng/khung hình.

Fallback thủ công vẫn yêu cầu đủ thứ tự bước và khoảng cách thời gian do server cấp. Fallback không phải xác minh pose/liveness tự động; không dùng nó làm căn cứ tự duyệt.

## Kết quả kiểm thử và giới hạn

- `node --test frontend/tests/face-guided-scan.test.mjs frontend/tests/kyc-local-storage.test.mjs`: **15 passed**.
- Frontend suite: **26 passed, 6 failed**. Sáu lỗi đã tồn tại trên baseline `develop`: hai kiểm tra legacy avatar trong `avatar-no-base64.test.mjs`, dashboard phí nền tảng và ba kiểm tra contract/eKYC của store-orders. Không thuộc phạm vi quét mặt 11B.
- Backend KYC API/guided/vendor tests: **25 passed** khi dùng cấu hình ngưỡng hợp lệ chỉ trong tiến trình test. `test_kyc_config.py`: **10 passed** qua runner cô lập cấu hình. Chạy pytest trực tiếp vẫn bị lỗi thu thập do biến `KYC_MATCH_THRESHOLD` rỗng trong cấu hình môi trường cục bộ; không chỉnh sửa hoặc ghi lại `.env`.
- `node --check` cho các module JavaScript đã sửa, hai inline script trong `profile.html` và `git diff --check`: thành công.
- **Blocked — kiểm tra thiết bị thật:** `frontend/vendor/mediapipe/` hiện chỉ có manifest/license/notice, thiếu bundle, WASM và model; cần chạy script tải asset và thử trên thiết bị thật trước khi nghiệm thu camera.
- **Blocked — pháp lý:** consent và các mốc retention là bản kỹ thuật, chưa được pháp chế phê duyệt.
