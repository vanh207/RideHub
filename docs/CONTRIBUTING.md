# Quy tắc đóng góp mã nguồn RideHub

## Trước khi mở pull request

- Đồng bộ nhánh với `develop` mới nhất bằng rebase hoặc merge trước khi mở pull request.
- Chạy các test liên quan và kiểm tra thay đổi đầy đủ; ghi rõ test nào chưa chạy.
- Không thay toàn bộ tệp bằng bản cũ để xử lý hồi quy hoặc xung đột. Đọc cả hai phía và gộp các thay đổi hợp lệ.
- Khi giải quyết xung đột, giữ cả hai thay đổi nếu chúng không loại trừ nhau; xác minh lại hành vi và API contract sau khi gộp.
- Chạy bộ dò thay đổi bị ghi đè từ thư mục gốc repository:

  ```powershell
  .\backend\.venv\Scripts\python.exe scripts\qa\detect_reverted_changes.py `
    --branch develop `
    --current-ref HEAD `
    --paths frontend backend\app backend\sql\migrations `
    --reviewed-file scripts\qa\detect_reverted_changes_reviewed.json
  ```

- Đối chiếu cảnh báo với diff và test. Cập nhật manifest review chỉ sau khi đã kiểm tra thủ công từng phát hiện.

## Tệp thường được nhiều nhánh cùng sửa

Hãy kiểm tra lịch sử và các thay đổi ở cả hai nhánh trước khi sửa các tệp sau:

- `frontend/profile.html`
- `frontend/js/pages/store-orders.js`
- `frontend/js/store_revenue_dashboard.js`
- `backend/app/main.py`
- `backend/app/routers/payment.py`
- Các tệp `backend/app/**/booking*.py`

Sau khi gộp, chạy test liên quan đến mọi luồng bị ảnh hưởng; không chỉ kiểm tra chuỗi mã nguồn nếu có thể kiểm thử hành vi.
