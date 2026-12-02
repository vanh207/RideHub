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

- `node --test frontend/tests`: **39 passed, 0 failed**. Sáu lỗi baseline đã được sửa: avatar không còn lưu base64/blob (2), phí dashboard dùng policy backend (1), và contract/API/eKYC của store-orders (3).
- `backend/.venv/Scripts/python.exe -m pytest -v` chạy trực tiếp, không override cấu hình môi trường: **497 passed, 62 skipped, 0 failed** (559 collected; 73 warnings). Các ca lỗi ban đầu về chatbot, UUID phiên chat, quyền xem trạng thái thanh toán và kiểm tra permission trên Windows đã được sửa. Cấu hình `KYC_MATCH_THRESHOLD` rỗng/trắng được coi là chưa cấu hình; test bao gồm `""`, `"   "` và `None`. Không đọc hoặc chỉnh sửa `.env`.
- `frontend/scripts/fetch-mediapipe.sh`: chạy thành công trên Windows qua Git Bash. Gói MediaPipe `1.2.3` và model FaceLandmarker đã được kiểm tra SHA-256 khớp giá trị ghim; script nay xác minh hash cả gói lẫn model. WASM/model được tải vào `frontend/vendor/mediapipe/` và bị `.gitignore` loại khỏi Git.
- `node --check` cho các module JavaScript đã sửa, hai inline script trong `profile.html` và `git diff --check`: thành công.
- **Blocked — kiểm tra thiết bị thật:** assets đã sẵn sàng, nhưng chưa chạy camera trên điện thoại/webcam vật lý. Cần mở trang thử trên môi trường HTTPS hoặc localhost có quyền camera và điền kết quả vào `docs/kyc/face-scan-device-test-matrix.md`; các ô kết quả vẫn để trống.
- **Blocked — pháp lý:** consent và các mốc retention là bản kỹ thuật, chưa được pháp chế phê duyệt.
- Còn 73 cảnh báo Pydantic deprecation từ các trường `Field(example=...)`; chúng không làm fail test và không thuộc thay đổi 11B.
