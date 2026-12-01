-- FIXNEXT: chuẩn hóa trạng thái legacy BOOKED trên bảng bookings.
-- BOOKED tương đương DEPOSIT_PAID theo app/core/booking_status.py.
-- Không sửa booking_status_histories vì đây là dữ liệu audit lịch sử.
-- Chạy trên bản sao DB trước; kiểm tra số dòng trước/sau khi chạy production.

-- 1) Sao lưu toàn bộ đơn đang mang trạng thái legacy BOOKED.
-- Dùng bảng LIKE + INSERT IGNORE để chạy lại không nhân đôi bản ghi backup.
CREATE TABLE IF NOT EXISTS bookings_booked_backup_20261201 LIKE bookings;

INSERT IGNORE INTO bookings_booked_backup_20261201
SELECT *
FROM bookings
WHERE status = 'BOOKED';

-- 2) Chỉ đổi trạng thái, giữ nguyên các cột nghiệp vụ khác.
UPDATE bookings
SET status = 'DEPOSIT_PAID',
    updated_at = CURRENT_TIMESTAMP
WHERE status = 'BOOKED';

-- 3) Kiểm tra sau migration: cả hai truy vấn phải trả 0.
SELECT COUNT(*) AS remaining_booked FROM bookings WHERE status = 'BOOKED';
SELECT COUNT(*) AS backed_up_booked FROM bookings_booked_backup_20261201 WHERE status = 'BOOKED';
