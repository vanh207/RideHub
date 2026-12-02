# ADR-0003: Guided liveness xử lý landmark phía client

- **Trạng thái:** Đã triển khai kỹ thuật; chưa được review pháp lý.
- **Ngày:** 2026-12

## Bối cảnh

Quy trình eKYC cần hướng dẫn người dùng tạo một chuỗi khung khuôn mặt có tư thế khác nhau. Luồng phải nêu rõ dữ liệu nào rời thiết bị, giảm gửi dữ liệu không cần thiết và không để kết quả client tự quyết định phê duyệt hồ sơ.

## Quyết định

- MediaPipe Face Landmarker chạy trong trình duyệt với model/WASM được lưu cùng ứng dụng.
- Luồng video trực tiếp chỉ dùng để phát hiện landmark, kiểm tra chất lượng khung và hướng dẫn người dùng; không ghi video, không gửi video và không gửi dữ liệu camera tới dịch vụ ngoài.
- Sau thao tác chụp theo chuỗi challenge, chỉ các khung JPEG được gửi qua API eKYC RideHub. Backend xác thực thứ tự, khoảng thời gian, kích thước và lưu khung trong khu vực riêng.
- Tọa độ pose và màu hướng dẫn trên client không phải bằng chứng chống giả mạo và không quyết định trạng thái duyệt. Admin đối chiếu hồ sơ và quyết định cuối.
- Khung mặt mặc định được dọn sau 30 ngày kể từ khi phiên hết hạn; ảnh giấy tờ/hồ sơ định danh mặc định sau 180 ngày từ ngày tạo. Đây là giả định kỹ thuật, cần được pháp chế xác nhận.
- Phiên bản đồng ý hiện tại là `2026-12-v3`; mọi thay đổi phạm vi xử lý, mục đích hoặc bên nhận dữ liệu phải cập nhật đồng bộ frontend/backend và phiên bản consent.

## Hệ quả

- Khi model/WASM chưa có hoặc không tải được, người dùng được dùng cách chụp thường; lỗi không được biến thành trạng thái quét thành công.
- Với phiên `guided`, fallback chụp thủ công vẫn yêu cầu đủ từng bước do máy chủ cấp; fallback không tuyên bố đã xác minh pose tự động. Phiên `single` tiếp tục dùng ảnh đơn như trước.
- Trang thử thiết bị `frontend/pages/test-kyc-face.html` chỉ dành cho phát triển và không gọi API/upload dữ liệu.
- Cần kiểm thử thủ công trên thiết bị thật; ma trận được ghi tại `face-scan-device-test-matrix.md`.
- Thời hạn retention, nội dung đồng ý và cách trình bày dữ liệu vẫn cần legal review trước khi phát hành.
