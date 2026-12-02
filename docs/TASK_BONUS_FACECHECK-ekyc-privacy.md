CHƯA ĐƯỢC REVIEW PHÁP LÝ

# Chính sách xử lý dữ liệu eKYC — TASK_BONUS_FACECHECK

Tài liệu này là bản nháp kỹ thuật, chưa có hiệu lực cho người dùng cuối.

## 1. Phạm vi dữ liệu

RideHub xử lý các nhóm dữ liệu sau khi khách đồng ý xác thực danh tính:

- Thông tin khai báo trên CCCD: số giấy tờ, họ tên, ngày sinh, ngày cấp, ngày hết hạn, giới tính, địa chỉ.
- Ảnh mặt trước, mặt sau CCCD và ảnh khuôn mặt kèm thử thách của phiên.
- Với chế độ quét nhiều góc (`guided`), thêm tối đa 4 khung khuôn mặt tương ứng chuỗi động tác do máy chủ cấp; khung `CENTER` được dùng làm ảnh đại diện khuôn mặt của phiên.
- Kết quả kiểm tra máy: cờ QR, cờ chất lượng ảnh, điểm so khớp do provider trả về (`mock`, nhà cung cấp giả hoặc mô hình local), kết quả liveness và các cờ hướng dẫn (`frames_too_similar`, `liveness_steps_incomplete`, `liveness_unverified`, `guided_liveness_skipped`).

Máy không tự động phê duyệt hay từ chối hồ sơ. Admin là người đưa ra quyết định cuối cùng.

## 2. Căn cứ xử lý và đồng ý

- Phiên bản đồng ý hiện tại: `2026-12-v3`.
- Frontend phải hiển thị nội dung đồng ý trước khi tạo phiên eKYC.
- Backend lưu phiên bản đồng ý, thời điểm đồng ý và IP của client.
- Người dùng có thể yêu cầu xóa dữ liệu theo mục 5.

### 2.1. Nhà cung cấp eKYC qua HTTP

- `KYC_FACE_PROVIDER=vendor_http` dùng hợp đồng trung lập của RideHub. Khi trỏ tới localhost (`127.0.0.1`, `localhost`, `::1`), đây là nhà cung cấp mô phỏng (`tools/fake_ekyc_vendor`), không gửi dữ liệu ra bên ngoài và mọi kết quả đều có cờ `vendor_simulated`.
- Nếu URL không phải localhost, backend chỉ gửi ảnh khi `KYC_VENDOR_DATA_SHARING_CONFIRMED=true` **và** phiên bản đồng ý đã được cập nhật để nêu rõ bên xử lý thứ ba. Nếu chưa đạt, factory rơi về `manual` và gắn cờ `vendor_sharing_not_confirmed` cho admin.
- Lỗi nhà cung cấp (timeout, 5xx, 429, hết hạn mức, sai hợp đồng) chỉ tạo cờ và `vendor_trace_id`; hồ sơ vẫn do admin quyết, không tự duyệt/từ chối.

### 2.2. Mô hình mã nguồn mở chạy cục bộ

- `KYC_FACE_PROVIDER=local_ml` chạy mô hình embedding ONNX trong cùng tiến trình backend, đọc ảnh từ `KYC_PRIVATE_UPLOAD_DIR`; không gửi ảnh tới dịch vụ nào, không có khóa API và không tải mô hình từ Internet.
- File model phải được cung cấp sẵn tại `KYC_LOCAL_MODEL_PATH` và khớp `KYC_LOCAL_MODEL_SHA256`. Provider từ chối đường dẫn dạng URL; thiếu dependency, thiếu file, sai hash hoặc cấu hình sai thì rơi về `manual` với cờ `local_*`.
- Ảnh của khách không được dùng để huấn luyện/tinh chỉnh mô hình. Điểm local chỉ mang tính tham khảo (`local_score_uncalibrated`), không thay thế liveness và không tự duyệt/từ chối hồ sơ.
- Bật chế độ này không làm thay đổi đối tượng xử lý dữ liệu: vẫn là máy chủ RideHub. Khi chuyển sang nhà cung cấp HTTP ngoài máy, phải áp dụng mục 2.1 và cập nhật phiên bản đồng ý.

### 2.3. Quét khuôn mặt nhiều góc trên trình duyệt

- MediaPipe Face Landmarker chạy hoàn toàn trong trình duyệt, đọc luồng camera cục bộ để hướng dẫn người dùng và không gửi frame nào tới Google hay dịch vụ ngoài.
- Video camera chỉ được xử lý trực tiếp trong trình duyệt; chỉ các khung JPEG đã chụp theo chuỗi hướng dẫn mới được gửi tới máy chủ RideHub. Trình duyệt không ghi video hoặc ảnh eKYC vào `localStorage`; bản xem trước chỉ tồn tại trong phiên hiện tại.
- WASM, model và bundle MediaPipe được tự lưu trữ tại `frontend/vendor/mediapipe/` khi chạy `frontend/scripts/fetch-mediapipe.sh`; không tải từ CDN lúc chạy và không commit các file nhị phân này.
- Máy chủ cấp chuỗi động tác cho từng phiên và kiểm tra lại thứ tự, thời gian, kích thước, trùng nội dung và dHash; điểm/pose do trình duyệt tính chỉ dùng để hướng dẫn, không dùng để tự động duyệt.
- Ảnh khung quét được gửi tới máy chủ RideHub và lưu cùng phiên eKYC. Kết quả liveness vẫn chỉ là cờ tham khảo để admin đối chiếu.

## 3. Lưu trữ và truy cập

- Ảnh được lưu trong thư mục riêng `KYC_PRIVATE_UPLOAD_DIR`, tên do hệ thống sinh, không trả URL công khai. Với `local_ml`, provider chỉ đọc bytes trong tiến trình backend để tính điểm rồi bỏ qua bộ nhớ tạm.
- API xem ảnh chỉ dành cho admin/operator có quyền, trả header `Cache-Control: no-store` và `X-Content-Type-Options: nosniff`.
- Mọi thao tác tạo phiên, nộp hồ sơ và xem ảnh đều được ghi audit log; log không chứa ảnh, base64 hay số CCCD đầy đủ.
- `GET /api/kyc/me` chỉ trả số CCCD dạng che một phần. `GET /api/bookings/{booking_id}/customer-identity` chỉ trả số đầy đủ cho admin/chủ cửa hàng/nhân viên được phân công của đơn đó, ghi audit `CUSTOMER_IDENTITY_VIEW` và không lưu số CCCD vào log.

## 4. Thời gian lưu trữ

- Ảnh khuôn mặt, bao gồm các khung quét `guided`: xóa sau `KYC_FACE_RETENTION_DAYS` = 30 ngày kể từ thời điểm phiên hết hạn.
- Ảnh CCCD và hồ sơ định danh: xóa sau `KYC_ID_RETENTION_DAYS` = 180 ngày kể từ ngày tạo.
- Các mốc lưu trữ trên là thời hạn tối đa dự kiến trong backend; thời gian thực tế còn phụ thuộc job cleanup chạy thành công. Đây là giả định kỹ thuật, chưa được pháp chế phê duyệt.
- Job nền `kyc_cleanup_job` chạy mỗi `KYC_CLEANUP_JOB_INTERVAL_SECONDS` giây, xử lý theo batch `KYC_CLEANUP_BATCH_SIZE`.
- Mỗi lượt xóa ghi audit với mã `KYC_CLEANUP_FACE` hoặc `KYC_CLEANUP_DELETE`.
- Nếu xóa file thất bại, hệ thống ghi cảnh báo để vận hành xử lý thủ công.

Các mốc 30/180 ngày là giả định kỹ thuật, chưa được pháp chế phê duyệt.

## 5. Quyền của người dùng

Người dùng có thể yêu cầu truy cập, chỉnh sửa hoặc xóa dữ liệu eKYC qua:

- Email liên hệ: `KYC_PRIVACY_CONTACT_EMAIL` = `vietanh282007@gmail.com`.
- Người review nội bộ: `KYC_LEGAL_REVIEWER` = `Đỗ Việt Anh`.

Yêu cầu xóa phải được đối chiếu với hợp đồng thuê xe còn hiệu lực trước khi thực hiện.

## 6. Giới hạn kỹ thuật đã biết

- Đọc QR CCCD là tính năng thử nghiệm, chưa kiểm chứng với thẻ thật; mặc định có thể trả cờ `qr_unavailable`.
- Provider mặc định là `manual`, không trả điểm số; `local_ml` chỉ trả điểm tham khảo và chưa hiệu chỉnh ngưỡng tự động.
- Bộ giới hạn số lần thử eKYC mặc định lưu trong database (`rate_limit_locks`, `rate_limit_events`) để dùng chung giữa các tiến trình; `KYC_RATE_LIMIT_BACKEND=memory` chỉ nên dùng khi chạy đơn tiến trình. Nếu DB không dùng được, hệ thống rơi về bộ đếm bộ nhớ của từng tiến trình.
- Nhà cung cấp mô phỏng chỉ tạo điểm/quyết định giả để thử luồng; không phải biện pháp chống giả mạo thật.
- Quét nhiều góc chỉ là hướng dẫn tương tác và kiểm tra tính nhất quán cơ bản, không phải biện pháp chống deepfake hay giả mạo danh tính. Không tuyên bố đạt chuẩn eKYC của ngân hàng/tổ chức tài chính.
- `local_ml` dùng phát hiện khuôn mặt Haar và embedding ONNX, chưa căn chỉnh landmark; điểm có thể sai với ảnh CCCD thực tế. Admin luôn đối chiếu ảnh gốc.
- Chưa tích hợp nhà cung cấp nhận dạng khuôn mặt thương mại. Khi có hợp đồng thật, chỉ thêm lớp ánh xạ theo `TEMPLATE_vendor.py`, đồng thời cập nhật phiên bản đồng ý và tài liệu này trước khi bật `KYC_VENDOR_DATA_SHARING_CONFIRMED`.
