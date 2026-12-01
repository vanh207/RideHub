-- FIXNEXT: rollback chuẩn hóa trạng thái legacy BOOKED.
-- Chỉ khôi phục các đơn đang DEPOSIT_PAID có trong bảng backup và backup ghi nhận BOOKED.
-- Không đổi các đơn DEPOSIT_PAID khác. Giữ bảng backup để đối soát/audit.

UPDATE bookings AS b
JOIN bookings_booked_backup_20261201 AS bk ON b.id = bk.id
SET b.status = bk.status,
    b.updated_at = bk.updated_at
WHERE b.status = 'DEPOSIT_PAID'
  AND bk.status = 'BOOKED';

-- Kiểm tra sau rollback: phải bằng số dòng BOOKED đã backup.
SELECT COUNT(*) AS restored_booked
FROM bookings
WHERE status = 'BOOKED';
