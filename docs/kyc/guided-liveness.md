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
- Đổi consent version trong `KYC_CONSENT_VERSION` khi thay đổi phạm vi dữ liệu; phiên bản hiện tại là `2026-12-v2`.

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

Phản hồi có `liveness_mode` và `liveness_steps`. Nếu người dùng tải lại trang giữa chừng, gọi `GET /api/kyc/sessions/active` để lấy lại phiên đang dở, challenge và chuỗi bước; endpoint trả `404 KYC_SESSION_NOT_FOUND` khi không có phiên, `400 KYC_SESSION_EXPIRED` khi phiên đã hết hạn (sau đó có thể tạo phiên mới) và `409 KYC_SESSION_USED` khi phiên đã nộp.

Với `guided`, upload ảnh CCCD như cũ, sau đó gửi các khung:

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

## 9. Giới hạn

- Chưa có đánh giá chống deepfake, replay hoặc tấn công camera ảo.
- Chưa có E2E browser tự động trong CI.
- Chưa chạy với MySQL thật trong môi trường phát triển cục bộ; test MySQL-dependent có thể bị skip.
