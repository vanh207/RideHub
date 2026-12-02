# Luồng Chi Tiết Từng Chức Năng Hệ Thống RideHub

Tài liệu mô tả luồng xử lý chi tiết từ giao diện đến backend và cơ sở dữ liệu cho **từng chức năng** trong nền tảng thuê xe tự lái **RideHub**, chuẩn hóa theo **4 vai trò (RBAC)**:

1. **`guest` (Khách vãng lai):** Chưa đăng nhập; chỉ xem trang công khai, tìm kiếm xe trống, xem chính sách công khai và chat hỏi đáp FAQ / tìm xe.
2. **`customer` (Khách hàng):** Đã đăng nhập; thực hiện eKYC, kiểm tra điều kiện thuê, đặt giữ chỗ, thanh toán cọc, ký biên bản giao/nhận xe, hủy đơn, đánh giá/khiếu nại, tra cứu đơn qua Chatbot và đăng ký mở cửa hàng.
3. **`store_owner` (Chủ cửa hàng):** Quản lý cửa hàng, danh sách xe, máy trạng thái xe, lịch xe, điểm/phí giao nhận; duyệt/từ chối đơn `DEPOSIT_PAID`; lập/ký biên bản `CHECK_OUT` & `CHECK_IN`; tất toán đơn; xem doanh thu cửa hàng và chat với khách.
4. **`admin` (Quản trị viên):** Duyệt đăng ký cửa hàng, duyệt/kiểm tra ảnh eKYC, xử lý bất thường thanh toán & xác nhận hoàn tiền, đối soát sao kê, cấu hình `SystemPolicy`, quản lý kho tri thức `FAQ`, tra cứu `AuditLog` và xem báo cáo toàn nền tảng.

---

## Tổng quan ma trận sơ đồ trực quan

- **Luồng nghiệp vụ đặt thuê xe E2E:** [ridehub-booking-flow.html](ridehub-booking-flow.html)
- **Kiến trúc & luồng dữ liệu 3 tầng:** [ridehub-system-architecture.html](ridehub-system-architecture.html)

---

## 1. Xác thực tài khoản, Firebase & Phân quyền 4 vai trò (Auth & RBAC)

- **Sơ đồ:** [flow-01-auth-rbac.html](flow-01-auth-rbac.html)
- **Tác nhân:** `guest` → `customer` / `store_owner` / `admin`
- **Module chính:** `backend/app/routers/login.py`, `backend/app/services/login.py`, `backend/app/core/dependencies.py`, `backend/app/core/auth_rate_limit.py`

### Luồng chi tiết từng bước
1. **Truy cập công khai (`guest`):** Người dùng chưa đăng nhập gọi các endpoint public (`/api/vehicles/search`, `/api/policies`, `/api/chat/message` phần FAQ) mà không cần JWT.
2. **Gửi yêu cầu đăng ký / đăng nhập:** Từ `frontend/auth.html`, client gọi:
   - `POST /api/auth/register` (Email, SĐT, mật khẩu)
   - `POST /api/auth/login` (Email + mật khẩu)
   - `POST /api/auth/firebase-login` (Google OAuth / Phone OTP gửi `id_token`)
   - Hỗ trợ phụ: `POST /api/auth/resend-verification`, `GET /api/auth/check-verification`, `POST /api/auth/forgot-password`
3. **Kiểm tra Rate Limit:** Middleware `limit_login_attempts` / `limit_auth_sensitive_attempts` kiểm tra ngưỡng gọi (mặc định `5 lần / 60 giây`). Nếu vượt ngưỡng → trả `HTTP 429`.
4. **Xác thực thông tin & trạng thái:**
   - Nếu đăng ký: tạo user trên Firebase Auth, gửi email xác thực Firebase, lưu user vào bảng `users` (MySQL).
   - Nếu đăng nhập: kiểm tra mật khẩu hoặc xác thực `id_token` qua Firebase Admin SDK; kiểm tra `users.status == "active"`. Nếu sai hoặc bị khóa → trả `HTTP 401`.
5. **Cấp JWT & lưu Cookie phiên:** Hệ thống sinh `access_token` và `refresh_token`, đồng thời ghi cookie `ridehub_token`, `access_token`, `ridehub_refresh_token` (`httponly=False`, `samesite="lax"`).
6. **Kiểm tra RBAC trên mỗi API:** Dependency `get_current_user` giải mã JWT và `require_roles(...)` đối chiếu vai trò thực tế của user:
   - Đủ quyền → đi vào nghiệp vụ tương ứng của `customer`, `store_owner` hoặc `admin`.
   - Không đủ quyền → chặn ngay với `HTTP 403 Forbidden`.
7. **Đăng xuất:** `POST /api/auth/logout` xóa toàn bộ 3 cookie phiên trên trình duyệt.

---

## 2. Xác thực danh tính điện tử eKYC & Kiểm duyệt hồ sơ

- **Sơ đồ:** [flow-02-ekyc-verification.html](flow-02-ekyc-verification.html)
- **Tác nhân:** `customer`, `admin`
- **Module chính:** `backend/app/routers/kyc.py`, `backend/app/routers/admin_reviews.py`, `backend/app/services/kyc_service.py`, `backend/app/services/ekyc/circuit.py`, `backend/app/jobs/kyc_cleanup_job.py`

### Luồng chi tiết từng bước
1. **Tạo phiên eKYC & xác nhận đồng ý:** `customer` gọi `POST /api/kyc/sessions` kèm consent.
   - Hệ thống kiểm tra `KYC_ENABLED`, áp dụng rate limit theo phút (`enforce_kyc_rate_limit`) và giới hạn số phiên mỗi ngày (`enforce_kyc_daily_session_limit`).
   - Tạo `KycSession` ở trạng thái `CONSENTED` kèm thời hạn hết phiên (`expires_at`).
2. **Tải ảnh CCCD, GPLX & Selfie:** `customer` gọi `POST /api/kyc/sessions/{session_id}/images/{kind}` (kèm `challenge` liveness nếu là ảnh khuôn mặt).
   - Kiểm tra phiên còn hạn, chưa dùng (`SUBMITTED`/`APPROVED`/`REJECTED`/`EXPIRED`), chưa vượt `KYC_MAX_UPLOADS_PER_SESSION`, và kích thước ≤ `KYC_MAX_UPLOAD_BYTES`.
   - `inspect_and_normalize_image` kiểm tra định dạng/chuẩn hóa ảnh và lưu vào kho riêng `private_uploads` qua `kyc_file_store` (không public qua thư mục tĩnh).
3. **Nộp hồ sơ & đối chiếu FaceMatch:** `customer` gọi `POST /api/kyc/sessions/{session_id}/submit`.
   - Hệ thống gọi `FaceVerificationProvider` được bảo vệ bởi `CircuitBreaker`.
   - Kiểm tra tuổi từ ngày sinh trên giấy tờ (phải đủ 18 tuổi) và điểm khớp khuôn mặt.
4. **Rẽ nhánh kết quả tự động:**
   - *Nhà cung cấp lỗi liên tiếp / Circuit Breaker mở (`OPEN`) hoặc điểm nghi vấn:* gắn cờ chờ Admin xử lý thủ công (`SUBMITTED`).
   - *Phiên quá hạn trong quá trình thao tác:* chuyển `EXPIRED`; job nền `kyc_cleanup_job` định kỳ dọn dẹp phiên/tệp hết hạn.
5. **Admin kiểm duyệt & xem ảnh bảo mật:**
   - `admin` xem ảnh qua `GET /api/admin/kyc/{session_id}/images/{kind}` (trả header `Cache-Control: no-store` và `X-Content-Type-Options: nosniff`).
   - Nếu cần chạy lại so khớp AI: `admin` gọi `POST /api/admin/kyc/{session_id}/reverify`.
   - `admin` ra quyết định duyệt/từ chối qua `/api/admin/reviews/...`:
     - **Duyệt:** cập nhật giấy tờ & `KycSession` → `APPROVED`, cho phép khách đặt xe.
     - **Từ chối:** cập nhật → `REJECTED`, lưu `reject_reason` và tạo `Notification` báo khách bổ sung lại.
6. **Bảo vệ riêng tư khi hiển thị:** `GET /api/kyc/me` trả trạng thái kèm số CCCD/GPLX đã che bớt ký tự đầu (`_mask_number`).

---

## 3. Tìm kiếm xe công khai & Kiểm tra điều kiện thuê

- **Sơ đồ:** [flow-03-search-booking-hold.html](flow-03-search-booking-hold.html) (phần đầu)
- **Tác nhân:** `guest`, `customer`
- **Module chính:** `backend/app/routers/vehicles.py`, `backend/app/routers/bookings.py`, `backend/app/services/booking_eligibility.py`

### Luồng chi tiết từng bước
1. **Tìm kiếm xe công khai (`guest` / `customer`):** Gọi `GET /api/vehicles/search` với bộ lọc `area` (khớp `stores.city` hoặc `delivery_points.area`), loại xe (`MOTORBIKE` / `CAR`), khoảng giá, và khung giờ nhận/trả.
   - Hệ thống chỉ trả về các xe `is_active = True`, cửa hàng đang hoạt động và không bị chặn lịch bởi `Booking` / `VehicleSchedule` đang hiệu lực.
2. **Kiểm tra điều kiện thuê (`customer`):** Trước khi tạo đơn hoặc tạo thanh toán, frontend gọi `POST /api/bookings/check-eligibility` (hoặc backend tự gọi `check_customer_can_rent`).
3. **Các quy tắc kiểm tra trong `check_customer_can_rent`:**
   - Loại xe chuẩn hóa về `MOTORBIKE` hoặc `CAR`.
   - Khách phải có `date_of_birth` và **đủ 18 tuổi** tính tại ngày bắt đầu thuê (`rental_start`).
   - Khách phải có GPLX đã được duyệt phù hợp loại xe:
     - `MOTORBIKE`: hạng `A1`, `A2`, `A3`, `A4`
     - `CAR`: hạng `B1`, `B2`, `C`, `D1`, `D2`, `D`, `E`
   - GPLX phải còn hạn sử dụng tại ngày nhận xe (`expiry_date >= rental_start.date()`).
4. **Kết quả:** Không đạt → trả `eligible = false` kèm danh sách lý do chi tiết (hoặc chặn `422` / `403` khi cố đặt/thanh toán).

---

## 4. Đặt xe & Khóa giữ chỗ 30 phút (Booking Hold)

- **Sơ đồ:** [flow-03-search-booking-hold.html](flow-03-search-booking-hold.html)
- **Tác nhân:** `customer`, Hệ thống (MySQL Transaction)
- **Module chính:** `backend/app/routers/bookings.py`, `backend/app/crud/booking.py`, `backend/app/core/booking_status.py`

### Luồng chi tiết từng bước
1. **Gửi yêu cầu đặt xe:** `customer` chọn xe, thời gian nhận/trả, điểm giao nhận, loại cọc (`deposit_type`) và gọi `POST /api/bookings`.
2. **Validate đầu vào & điều kiện:**
   - Kiểm tra thời lượng thuê (`BR-02`): tối thiểu `4 giờ`, tối đa `30 ngày` (hoặc theo `SystemPolicy`).
   - Kiểm tra điều kiện người thuê (`eKYC` + tuổi + `GPLX`). Sai → trả `HTTP 422`.
3. **Khóa bi quan tránh đặt trùng (Concurrency Lock):**
   - Trong `create_booking_with_hold`, backend thực thi `SELECT ... FOR UPDATE` trên bản ghi `vehicles` tương ứng (tự thử lại tối đa `3 lần` nếu MySQL báo deadlock `1213` hoặc lock timeout `1205`).
4. **Kiểm tra xung đột lịch kèm đệm 60 phút (`BR-07`):**
   - Kiểm tra `VehicleReservation`, `VehicleSchedule` và các đơn ở trạng thái đang chặn (`PENDING_PAYMENT`, `DEPOSIT_PAID`, `CONFIRMED`, `IN_PROGRESS`, `PENDING_SETTLEMENT`) cộng thêm `BOOKING_BUFFER_MINUTES = 60 phút` trước và sau chuyến.
   - Nếu trùng → rollback và trả `HTTP 409 Conflict`.
5. **Tính tiền thuê & tiền cọc (`BR-03`):**
   - Dưới 24h: tính theo `price_per_hour` (nếu có); từ 24h trở lên: làm tròn lên theo ngày × `price_per_day`.
   - Tiền cọc: `30%` tổng tiền thuê, kẹp trong khoảng tối thiểu `200.000đ` và tối đa `1.000.000đ` (đọc động qua `db_policy_resolver`).
6. **Tạo giữ chỗ 30 phút:**
   - Commit đồng thời 3 bản ghi: `Booking` (`status = PENDING_PAYMENT`, `hold_expires_at = now + 30 phút`), `VehicleReservation (ACTIVE)` và `VehicleSchedule (ACTIVE)`.
   - Ghi nhật ký đầu tiên vào `BookingStatusHistory`.

---

## 5. Thanh toán cọc PayOS, Webhook, Xử lý bất thường & Hủy quá hạn

- **Sơ đồ:** [flow-04-payment-webhook-refund.html](flow-04-payment-webhook-refund.html)
- **Tác nhân:** `customer`, PayOS Gateway, Hệ thống (`booking_expiry_job`), `admin`
- **Module chính:** `backend/app/routers/payment.py`, `backend/app/services/payos_service.py`, `backend/app/services/payment_booking_reconciliation.py`, `backend/app/jobs/booking_expiry_job.py`

### Luồng chi tiết từng bước
1. **Khởi tạo mã QR / Link cọc PayOS:** `customer` gọi `POST /api/payments/deposit/payos`.
   - Kiểm tra quyền sở hữu đơn (`_get_owned_booking`), điều kiện thuê (`check_customer_can_rent`), trạng thái đơn phải là `PENDING_PAYMENT` và chưa quá `hold_expires_at` (nếu quá hạn → trả `HTTP 410 Gone` và nhả lịch).
   - Nếu đã có giao dịch `PAYOS` đang `PENDING` → trả lại thông tin QR cũ để tránh tạo trùng link. Nếu chưa → gọi PayOS tạo `order_code`, `checkout_url`, `qr_code` và lưu `PaymentTransaction (PENDING)`.
2. **Nhận Webhook bất đồng bộ từ PayOS:** PayOS gọi `POST /api/payments/webhook/payos` (hoặc các alias `/webhook/payos`, `/api/webhook/payos`).
   - **Lớp 1 — Chữ ký & Idempotency:** Xác thực chữ ký SDK/HMAC và kiểm tra `PaymentWebhookLog`. Sai chữ ký hoặc trùng log đã xử lý → ghi log (`REJECTED_INVALID_SIGNATURE` / bỏ qua idempotent), không cập nhật trùng.
   - **Lớp 2 — Số tiền & Thời hạn đơn:**
     - Sai số tiền thực nhận → đánh dấu `PaymentTransaction.status = AMOUNT_MISMATCH`.
     - Đơn đã ở trạng thái kết thúc (`EXPIRED`, `CANCELLED`, `COMPLETED`) → `apply_successful_payment_to_booking` giữ nguyên trạng thái đơn (không mở lại để tránh trùng lịch) và tự tạo bản ghi `Refund (PENDING)` với lý do `PAID_AFTER_<STATUS>`.
     - Hợp lệ & còn hạn → cập nhật `PaymentTransaction (SUCCESS)` và chuyển `Booking` → `DEPOSIT_PAID`, ghi `BookingStatusHistory`.
3. **Đồng bộ chủ động khi Webhook trễ (Polling Fallback):**
   - Frontend tại `payment-qr.html` / `payment-result.html` gọi `GET /api/payments/booking/{booking_id}/status` hoặc `GET /api/payments/payos/order/{order_code}`.
   - Backend hỏi trực tiếp PayOS (`get_payment_link_information`); nếu PayOS đã báo `PAID` và đúng tiền → tự chốt `SUCCESS` & `DEPOSIT_PAID` ngay.
4. **Job nền quét đơn quá hạn giữ chỗ (`booking_expiry_job`):**
   - Định kỳ chạy `expire_hold_bookings` với `FOR UPDATE` trên các đơn `PENDING_PAYMENT` có `hold_expires_at <= now`.
   - **Chống race condition (`paid_race`):** Nếu kiểm tra thấy `get_paid_amount > 0` → không hủy đơn mà chuyển lên `DEPOSIT_PAID` (`PAYMENT_AFTER_HOLD_EXPIRY`).
   - Nếu chưa trả tiền → chuyển đơn sang `EXPIRED` và giải phóng `VehicleReservation` + `VehicleSchedule`.

---

## 6. Duyệt / Từ chối đơn, Hủy đơn, Hoàn tiền & Đối soát

- **Sơ đồ:** [flow-04-payment-webhook-refund.html](flow-04-payment-webhook-refund.html) & [flow-05-store-fleet-orders.html](flow-05-store-fleet-orders.html)
- **Tác nhân:** `store_owner`, `customer`, `admin`
- **Module chính:** `backend/app/crud/store_order_review.py`, `backend/app/crud/booking_cancellation.py`, `backend/app/services/payment_reconciliation.py`, `backend/app/routers/stores.py`

### Luồng chi tiết từng bước
1. **Chủ cửa hàng xử lý đơn đã cọc (`DEPOSIT_PAID`):**
   - `store_owner` (hoặc `admin`) xem danh sách đơn tại `GET /api/stores/orders` (RBAC kiểm tra đúng chủ sở hữu `store.owner_user_id == user.id`).
   - **Xác nhận (`store_confirm_booking`):** Đơn chuyển `DEPOSIT_PAID` → `CONFIRMED`, chốt lịch `VehicleReservation` & `VehicleSchedule`, ghi `BookingStatusHistory`, gửi email thông báo khách chuẩn bị nhận xe.
   - **Từ chối (`store_reject_booking`):** Bắt buộc nhập lý do tối thiểu 3 ký tự → đơn chuyển `CANCELLED` (`cancelled_by = STORE`), áp dụng **chính sách Zero-fee hoàn 100% cọc** (tạo `Refund`), nhả lịch xe và gửi email giải thích cho khách.
2. **Khách hàng hủy đơn (`customer`):**
   - Xem trước số tiền hoàn qua `GET /api/bookings/{booking_id}/refund-preview` (áp dụng cho `PENDING_PAYMENT`, `DEPOSIT_PAID`, `CONFIRMED`).
   - Gọi `POST /api/bookings/{booking_id}/cancel`: hệ thống tính mức hoàn theo `cancel_free_hours` (100%) và `cancel_partial_hours` trong `SystemPolicy`, tạo bản ghi `Refund` (nếu có tiền hoàn), nhả lịch xe và chuyển đơn sang `CANCELLED`.
3. **Admin xử lý bất thường & đối soát thanh toán:**
   - Xem danh sách giao dịch lệch tiền/trễ hạn/chờ hoàn tại `GET /api/payments/operations/anomalies`.
   - Tải lên sao kê từ cổng thanh toán vào `POST /api/payments/operations/reconciliation` để đối chiếu read-only (`MATCHED`, `MISMATCHED`, `MISSING_GATEWAY`, `MISSING_LOCAL`).
   - Chốt hoàn tiền các bản ghi `Refund PENDING` qua `POST /api/payments/operations/refunds/{refund_id}/confirm` (khóa dòng `FOR UPDATE`, chặn xác nhận trùng lần 2).

---

## 7. Đăng ký Cửa hàng, Quản lý Đội xe, Lịch xe & Điểm giao nhận

- **Sơ đồ:** [flow-05-store-fleet-orders.html](flow-05-store-fleet-orders.html)
- **Tác nhân:** `customer` (xin mở cửa hàng), `admin`, `store_owner`
- **Module chính:** `backend/app/routers/stores.py`, `backend/app/routers/admin_reviews.py`, `backend/app/routers/vehicles.py`, `backend/app/services/vehicle_state_machine.py`, `backend/app/routers/vehicle_schedules.py`, `backend/app/routers/delivery.py`

### Luồng chi tiết từng bước
1. **Đăng ký cửa hàng:** `customer` gửi `POST /api/stores/register` (`multipart/form-data` kèm ảnh/PDF GPKD và logo, có rate limit `limit_store_registration`). GPKD lưu vào `private_uploads`, đơn ở trạng thái `pending`.
2. **Admin duyệt cửa hàng:** `admin` xem GPKD qua `GET /api/stores/{store_id}/business-license` và duyệt qua `/api/admin/reviews/...`. Khi `approved`, hệ thống kích hoạt cửa hàng và nâng vai trò user lên `store_owner`.
3. **Thiết lập đội xe & điểm giao nhận (`store_owner`):**
   - Thêm xe (`POST /api/vehicles`): kiểm tra định dạng biển số VN (`30A-123.45`, `29B1-123.45`), chống trùng biển số, kiểm tra giá sàn (`CAR >= 300.000đ/ngày`, `MOTORBIKE >= 50.000đ/ngày`).
   - Cấu hình khu vực phí & điểm giao nhận (`/api/delivery/zones`, `/api/delivery/points`, phí không âm).
4. **Quản lý trạng thái xe (`vehicle_state_machine.py`):**
   - Mọi chuyển đổi trạng thái phải tuân thủ ma trận `TRANSITION_RULES` giữa 6 trạng thái: `AVAILABLE`, `RESERVED`, `RENTED`, `CLEANING`, `MAINTENANCE`, `OUT_OF_SERVICE`, và tự động ghi vào `VehicleStatusHistory`.
5. **Theo dõi lịch xe & doanh thu (`store_owner`):**
   - `GET /api/vehicle-schedules` tổng hợp lịch theo `day` / `week` / `month`, tự phát hiện xung đột trùng giờ (`ConflictAlert`) và cảnh báo bảo trì (`MaintenanceAlert`).
   - Xem KPI doanh thu cửa hàng qua `GET /api/stores/revenue-report`.

---

## 8. Giao nhận xe điện tử (Check-out / Check-in), Tất toán & Đánh giá

- **Sơ đồ:** [flow-06-handover-settlement.html](flow-06-handover-settlement.html)
- **Tác nhân:** `store_owner`, `customer`, `admin`
- **Module chính:** `backend/app/routers/handover.py`, `backend/app/crud/handover_protocol.py`, `backend/app/crud/booking_settlement.py`, `backend/app/crud/booking_feedback.py`

### Luồng chi tiết từng bước
1. **Lập biên bản giao xe (`CHECK_OUT`):** Khi đơn ở trạng thái `CONFIRMED`, `store_owner` gọi `POST /api/handover/checkout` ghi nhận ODO đầu, mức nhiên liệu, checklist, sơ đồ vết xước và thông tin tài sản thế chấp (`deposit_type`, `collateral_info`).
2. **Đính kèm ảnh 360° & xác nhận ảnh:**
   - Gọi `POST /api/handover/{id}/media` upload tối đa 10 MB/file (`JPEG/PNG/WEBP/HEIC/PDF`; suy ra extension từ MIME type thực tế, đặt tên UUID chống path traversal).
   - Hai bên xác nhận bộ ảnh giao xe qua `POST /api/handover/{id}/confirm-photos`.
3. **Ký số biên bản giao xe:** `store_owner` và `customer` lần lượt gọi `POST /api/handover/{id}/sign`. Khi đủ chữ ký 2 bên → biên bản chuyển `COMPLETED`, đơn chuyển `IN_PROGRESS`, xe chuyển `RENTED`.
4. **Trả xe & lập biên bản nhận lại (`CHECK_IN`):**
   - `store_owner` gọi `POST /api/handover/checkin` — tạo **bản ghi độc lập** (không ghi đè `CHECK_OUT` để bảo toàn bằng chứng đối chiếu).
   - Hệ thống đối chiếu ODO về, tính `excess_km` và `total_extra_fees` (phí vượt km, trễ giờ, hư hỏng theo `fee_policy`), cập nhật xử lý thế chấp (`collateral_status`).
   - Sau khi đủ chữ ký 2 bên trên biên bản `CHECK_IN` → đơn chuyển `PENDING_SETTLEMENT`.
5. **Tất toán & hoàn tất đơn:**
   - `store_owner` (hoặc `admin`) thu phần tiền thuê còn lại + phụ phí và gọi `POST /api/bookings/{id}/settle`.
   - `settle_booking` kiểm tra `amount_received` phải khớp chính xác công nợ; thành công → chuyển đơn sang `COMPLETED`, giải phóng `VehicleReservation` & `VehicleSchedule`, chuyển trạng thái xe.
6. **Đánh giá & khiếu nại sau chuyến (`customer`):**
   - Chỉ cho phép khi đơn đã `COMPLETED` và đúng `booking.customer_id`:
     - `POST /api/bookings/{id}/review` (1–5 sao, tối đa 1 lần/đơn).
     - `POST /api/bookings/{id}/complaint` (kèm bằng chứng `ComplaintEvidence`).

---

## 9. Trợ lý ảo Chatbot AI, Kho tri thức FAQ & Chat trực tiếp

- **Sơ đồ:** [flow-07-chatbot-rag-direct.html](flow-07-chatbot-rag-direct.html)
- **Tác nhân:** `guest`, `customer`, `store_owner`, `admin`
- **Module chính:** `backend/app/routers/chat.py`, `backend/app/crud/chat.py`, `backend/app/services/ai_service.py`, `backend/app/services/knowledge_base.py`

### Luồng chi tiết từng bước
1. **Nhận tin nhắn:** `guest` hoặc `customer` gửi `POST /api/chat/message` kèm `session_id` (UUID4) và nội dung câu hỏi. Backend nhận diện user tùy chọn qua JWT/Cookie (`_try_get_optional_user`).
2. **Kiểm tra Rate Limit:** `chatbot_rate_limiter` kiểm tra hạn mức theo `session_id@client_ip` (người dùng có thể xem qua `GET /api/chat/rate-limit-status`). Vượt hạn mức → trả `HTTP 429` kèm `RateLimitMeta`.
3. **Truy vấn RAG & Công cụ có kiểm soát:**
   - Tìm các mục liên quan trong Kho tri thức `FAQ` (`KnowledgeBaseService.search_knowledge`).
   - Nếu hỏi tìm xe → gọi tool `search_vehicles_for_chat` (mở cho cả `guest` và `customer`).
   - Nếu hỏi tra cứu đơn → bắt buộc đã đăng nhập (`customer`) và khóa lọc đúng `current_user.id` (`lookup_user_bookings_for_chat`), tuyệt đối không lộ đơn của người khác.
4. **Rẽ nhánh chuyển tiếp hoặc sinh câu trả lời AI:**
   - *Yêu cầu khiếu nại, hoàn tiền hoặc ngoài thẩm quyền AI:* chuyển tiếp sang kênh chat trực tiếp `dm_*` (`POST /api/chat/direct/send`) để trao đổi giữa `customer` ↔ `store_owner` ↔ `admin`.
   - *Câu hỏi tư vấn thông thường:* gọi `GeminiProvider` / `OpenAIProvider` với `SYSTEM_PROMPT` nghiêm cấm bịa giá/chính sách. Nếu mất key/lỗi mạng → tự chuyển sang `Knowledge Fallback` trả lời từ `FAQ` nội bộ.
5. **Lưu lịch sử & Quản trị tri thức:**
   - Lưu tin nhắn vào `ChatConversation` & `ChatMessage`; hỗ trợ xem lại (`/conversations/{session_id}/messages`) hoặc làm mới (`/reset`).
   - `admin` thực hiện CRUD Kho tri thức `FAQ` qua `/api/chat/knowledge-base` (các role khác bị chặn `403`).

---

## 10. Quản trị Chính sách động, Audit Log, Thông báo & Báo cáo Nền tảng

- **Sơ đồ:** [flow-08-admin-policy-audit-report.html](flow-08-admin-policy-audit-report.html)
- **Tác nhân:** `admin` (cấu hình & giám sát), toàn bộ hệ thống (thực thi & ghi log)
- **Module chính:** `backend/app/routers/policies.py`, `backend/app/middleware/audit_log.py`, `backend/app/routers/audit_logs.py`, `backend/app/routers/reports.py`, `backend/app/routers/notifications.py`

### Luồng chi tiết từng bước
1. **Cấu hình chính sách động (`SystemPolicy`):**
   - `admin` xem và cập nhật tham số qua `/api/admin/policies` (thời gian giữ chỗ, thời gian đệm, tỷ lệ/trần/sàn tiền cọc, mốc giờ hủy miễn phí/hoàn một phần, phụ phí & phí sàn).
   - Các module Booking, Cancellation, Handover đọc trực tiếp qua `db_policy_resolver`; `guest` / `customer` xem bản công khai tại `GET /api/policies`.
2. **Ghi vết kiểm toán tự động (`AuditLogMiddleware`):**
   - Middleware tự động bắt các thao tác nhạy cảm (duyệt hồ sơ/cửa hàng, đổi trạng thái xe/đơn, hoàn tiền, đổi chính sách) và ghi bản ghi vào `audit_logs`.
   - `admin` tra cứu, lọc theo `action`, `resource_type`, `user_id`, `status`, khoảng thời gian tại `GET /api/admin/audit-logs`.
3. **Thông báo & Email bất đồng bộ (`/api/notifications`):**
   - Hệ thống phát sinh thông báo trong ứng dụng (`Notification`) theo từng vai trò (`customer`, `store_owner`, `admin` — tự quy chuẩn alias cũ nếu có về 4 role chính) và gửi email nền qua `BackgroundTasks` (`email_service`).
4. **Báo cáo tổng hợp toàn nền tảng (`admin`):**
   - `admin` gọi `GET /api/reports/platform?from_date=...&to_date=...` (mặc định 30 ngày gần nhất, tối đa 367 ngày).
   - `build_platform_report` tổng hợp số liệu thanh toán, hoàn tiền, đơn thuê, phí `CHECK_IN`, người dùng, phương tiện và các giao dịch/webhook bất thường trên toàn hệ thống.
