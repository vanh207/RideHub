CHƯA ĐƯỢC REVIEW PHÁP LÝ

# Runbook: quét khuôn mặt nhiều góc (guided liveness)

## 1. Phạm vi

- Chế độ `guided` yêu cầu người dùng quay mặt theo chuỗi bước do máy chủ cấp, tối đa 4 khung.
- Chế độ `single` giữ nguyên luồng ảnh khuôn mặt cũ để tương thích ngược.
- Đây là lớp hướng dẫn và kiểm tra nhất quán cơ bản, không phải bằng chứng chống giả mạo và không tự động duyệt hồ sơ.

## 2. Cấu hình backend

```env
KYC_LIVENESS_MODE=guided
KYC_GUIDED_MAX_FRAMES=4
KYC_GUIDED_MIN_FRAME_WIDTH=480
KYC_GUIDED_MIN_FRAME_HEIGHT=480
KYC_GUIDED_MIN_FRAME_LONG_EDGE=640
KYC_GUIDED_MIN_STEP_GAP_MS=250
KYC_GUIDED_MAX_TOTAL_MS=45000
KYC_GUIDED_SIMILAR_DHASH_DISTANCE=2
```

- `KYC_LIVENESS_MODE=single`: tắt guided, dùng selfie cũ.
- Đổi consent version trong `KYC_CONSENT_VERSION` khi thay đổi phạm vi dữ liệu; phiên bản hiện tại là `2026-12-v3`.

## 3. Migration database

Chạy theo thứ tự trên môi trường có MySQL:

1. `backend/sql/migrations/FACESCAN_add_guided_liveness_fields.sql`
2. `backend/sql/migrations/FACESCAN_create_kyc_session_frames.sql`

Rollback tương ứng:

1. `FACESCAN_rollback_create_kyc_session_frames.sql`
2. `FACESCAN_rollback_add_guided_liveness_fields.sql`

## 4. Chuẩn bị MediaPipe phía frontend

```bash
cd frontend
./scripts/fetch-mediapipe.sh
```

Script tải `@mediapipe/tasks-vision@1.2.3` và model, kiểm tra SHA-256, rồi tạo:

- `frontend/vendor/mediapipe/vision_bundle.mjs`
- `frontend/vendor/mediapipe/wasm/`
- `frontend/vendor/mediapipe/models/face_landmarker.task`
- `frontend/vendor/mediapipe/manifest.json`
- `frontend/vendor/mediapipe/LICENSE-mediapipe.txt`
- `frontend/vendor/mediapipe/NOTICE.md`

Không commit WASM, model hoặc bundle nhị phân. Commit script, manifest, license và notice.

## 5. API guided

Tạo phiên:

```http
POST /api/kyc/sessions
```

Phản hồi có `liveness_mode` và `liveness_steps`. Với `guided`, upload ảnh CCCD như cũ, sau đó gửi các khung:

```http
POST /api/kyc/sessions/{session_id}/liveness-frames
Content-Type: multipart/form-data
```

- `frames`: lặp lại cho từng khung JPEG.
- `steps`: lặp lại đúng thứ tự, khớp `liveness_steps`.
- `captured_at_ms`: lặp lại timestamp monotonic của từng khung.

Gọi `POST /api/kyc/sessions/{session_id}/submit` sau khi upload khung thành công. Khi guided, không upload `selfie` legacy; máy chủ dùng khung `CENTER` làm `selfie_path`.

Admin xem khung:

- `GET /api/admin/kyc/{session_id}/frames`
- `GET /api/admin/kyc/{session_id}/frames/{frame_id}`

## 6. Kiểm tra phía máy chủ

- Phiên thuộc đúng người dùng, còn hạn và đúng trạng thái.
- Challenge khớp constant-time.
- Đúng thứ tự, không lặp bước, không thiếu bước.
- Khoảng cách giữa các khung >= `KYC_GUIDED_MIN_STEP_GAP_MS`, tổng thời gian <= `KYC_GUIDED_MAX_TOTAL_MS`.
- Số khung <= `KYC_GUIDED_MAX_FRAMES`, đúng định dạng/kích thước, xử lý EXIF.
- Không trùng nội dung (SHA-256) và không quá giống nhau (dHash).
- Khung dọc hợp lệ; `CENTER` được lưu làm ảnh khuôn mặt của phiên.

## 7. Cờ cần chú ý

- `client_pose_mismatch`: khung không khớp bước.
- `frames_too_similar`: các khung quá giống nhau.
- `liveness_steps_incomplete`: thiếu bước khi nộp.
- `liveness_unverified`: provider không xác nhận liveness.
- `guided_liveness_skipped`: phiên guided nhưng nộp theo selfie legacy.

Mọi cờ chỉ để admin đối chiếu, không tự động phê duyệt/từ chối.

## 8. Kiểm thử

```bash
cd backend && ../.venv/bin/python -m pytest -q tests/test_kyc_guided_liveness.py
cd frontend && node --test tests/face-guided-scan.test.mjs
```

Trước khi phát hành, kiểm tra thủ công trên trình duyệt có camera:

- `http://localhost` hoặc HTTPS (camera yêu cầu secure context).
- Model/WASM tải từ `/vendor/mediapipe/`, không có request CDN.
- Từ chối quyền camera hiển thị thông báo rõ ràng.
- Tải lại trang hoặc đổi tab dừng camera và không giữ frame trong localStorage.

## 10. Quyền riêng tư, retention và đồng ý

- Video camera chỉ được đọc trực tiếp trong trình duyệt để nhận diện landmark, không tạo video upload và không gửi video tới máy chủ hay nhà cung cấp ngoài.
- Chỉ các khung JPEG đã chụp theo chuỗi hướng dẫn được gửi qua `POST /api/kyc/sessions/{session_id}/liveness-frames`; khung lưu phía backend theo `KYC_FACE_RETENTION_DAYS` (mặc định 30 ngày từ khi phiên hết hạn).
- Ảnh CCCD/hồ sơ định danh phía backend theo `KYC_ID_RETENTION_DAYS` (mặc định 180 ngày từ ngày tạo). Job cleanup chạy theo `KYC_CLEANUP_JOB_INTERVAL_SECONDS` (mặc định mỗi giờ); mốc này là giả định kỹ thuật chưa được pháp chế phê duyệt.
- Ảnh/video eKYC không được lưu trong `localStorage`; ảnh chọn/chụp chỉ dùng tạm trong bộ nhớ của trang và được giải phóng khi rời luồng. Phiên bản đồng ý frontend/backend hiện là `2026-12-v3`; phải cập nhật đồng bộ nếu thay đổi dữ liệu, mục đích hoặc bên nhận dữ liệu.
- Phiên bản `2026-12-v3` mô tả xử lý video tại trình duyệt và upload các khung JPEG. Chưa có phê duyệt pháp lý; không phát hành như văn bản pháp lý đã có hiệu lực.
- Ngưỡng pose/chất lượng mặc định nằm trong `face-pose.mjs`; môi trường có thể ghi đè trước khi tải module qua `window.RIDEHUB_FACE_SCAN_THRESHOLDS`. Chỉ ghi đè các khóa đã khai báo trong `DEFAULT_FACE_SCAN_THRESHOLDS`; cấu hình không hợp lệ sẽ làm scan thất bại rõ ràng, không tự hạ ngưỡng.
- Nếu MediaPipe không tải được, người dùng vẫn có thể chụp thủ công theo từng bước mà server cấp. Cách này không kiểm tra pose tự động trên client; server vẫn kiểm tra thứ tự, khoảng thời gian, chất lượng cơ bản và độ tương đồng, còn admin quyết định hồ sơ.

## 9. Giới hạn

- Chưa có đánh giá chống deepfake, replay hoặc tấn công camera ảo.
- Chưa có E2E browser tự động trong CI.
- Chưa chạy với MySQL thật trong môi trường phát triển cục bộ; test MySQL-dependent có thể bị skip.
