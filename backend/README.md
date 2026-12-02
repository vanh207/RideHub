# Backend base: Python FastAPI + MySQL

Khung backend chung cho các nhóm thực tập lớp **HN-KS25-CNTT1**. Đã có sẵn:

- Kết nối **MySQL** bằng SQLAlchemy + PyMySQL, cấu hình đọc từ file `.env`
- **CRUD mẫu** cho bảng `items` (thêm / xem / sửa / xoá / tìm kiếm)
- Endpoint **health-check** `GET /api/health` kiểm tra kết nối DB
- **CORS** đã bật để frontend gọi được
- File `sql/init.sql` tạo database + bảng + dữ liệu mẫu, chạy bằng **MySQL Workbench**
- Trang tài liệu API tự sinh: http://127.0.0.1:8000/docs

## 1. Cần cài trước

| Phần mềm | Ghi chú |
|---|---|
| Python **3.10 trở lên** | https://www.python.org/downloads/ (Windows: tick **Add python.exe to PATH** khi cài) |
| MySQL Server 8 + MySQL Workbench | Bản các bạn đang dùng trên lớp là được |

Kiểm tra Python: mở terminal gõ `python --version` (Mac: `python3 --version`).

## 2. Cấu trúc thư mục

```
backend/
├── app/
│   ├── main.py            # Điểm khởi động: tạo app, bật CORS, gắn các router
│   ├── core/config.py     # Đọc cấu hình từ .env
│   ├── db/session.py      # Kết nối MySQL, hàm get_db()
│   ├── models/            # Model = bảng trong DB (item.py)
│   ├── schemas/           # Schema = dữ liệu vào/ra của API (item.py)
│   ├── crud/              # Hàm đọc/ghi DB (item.py)
│   └── routers/           # Khai báo các API (health.py, items.py)
├── sql/init.sql           # Tạo database + bảng + dữ liệu mẫu (chạy bằng Workbench)
├── requirements.txt       # Danh sách thư viện Python
├── .env.example           # Mẫu file cấu hình
└── docker-compose.yml     # KHÔNG bắt buộc, xem mục 8
```

Một request đi qua các lớp như sau:

```
Frontend --HTTP--> routers/items.py --> crud/item.py --> models/item.py --> MySQL
                   (kiểm tra dữ liệu bằng schemas/item.py)
```

## 3. Bước 1: tạo database bằng MySQL Workbench

1. Mở **MySQL Workbench**, bấm vào connection **Local instance MySQL80** (hoặc connection bạn hay dùng), nhập mật khẩu root.
2. Menu **File → Open SQL Script...**, chọn file `backend/sql/init.sql`.
3. Bấm nút **tia sét ⚡ (Execute)** để chạy cả file.
4. Ở khung **SCHEMAS** bên trái, bấm nút **Refresh ⟳**. Thấy `app_db` → `Tables` → `items` là xong.
5. Chuột phải bảng `items` → **Select Rows - Limit 1000** để xem 2 dòng dữ liệu mẫu.

> Nhớ lại thông tin connection (chuột phải connection ở màn hình Home → **Edit Connection**): **Hostname** (thường `127.0.0.1`), **Port** (thường `3306`), **Username** (thường `root`) và mật khẩu. Bước sau sẽ điền đúng các thông tin này.

## 4. Bước 2: tạo file `.env`

Mở terminal **trong thư mục `backend/`** (VS Code: chuột phải thư mục `backend` → *Open in Integrated Terminal*).

```bash
# Windows
copy .env.example .env
# Mac / Linux
cp .env.example .env
```

Mở file `.env`, điền **mật khẩu root MySQL** của bạn:

```
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=root
DB_PASSWORD=mat_khau_root_cua_ban
DB_NAME=app_db
```

### Secret xác thực và thanh toán

`JWT_SECRET_KEY` và `PAYMENT_GATEWAY_SECRET` phải được đặt thành các giá trị mạnh, ổn định trong `.env` hoặc secret manager khi chạy production hay nhiều worker. Nếu thiếu hoặc vẫn dùng giá trị mẫu, backend sinh giá trị ngẫu nhiên riêng cho từng tiến trình; restart sẽ làm token JWT cũ mất hiệu lực và chữ ký webhook không nhất quán giữa các worker. Backend cảnh báo tên cấu hình bị thiếu nhưng không ghi giá trị secret ra log. Cơ chế ngẫu nhiên hiện vẫn được giữ cho môi trường development một tiến trình.

## 5. Bước 3: cài thư viện Python

Tạo môi trường ảo (chỉ làm 1 lần):

```bash
python -m venv .venv
```

Kích hoạt môi trường ảo (làm lại **mỗi lần mở terminal mới**):

| Hệ điều hành | Lệnh |
|---|---|
| Windows PowerShell | `.venv\Scripts\Activate.ps1` |
| Windows CMD | `.venv\Scripts\activate.bat` |
| Mac / Linux | `source .venv/bin/activate` |

> PowerShell báo lỗi "running scripts is disabled"? Chạy một lần:
> `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`

Khi đầu dòng terminal hiện `(.venv)` là đã kích hoạt. Cài thư viện:

```bash
pip install -r requirements.txt
```

## 6. Bước 4: chạy server

```bash
uvicorn app.main:app --reload
```

Terminal in ra `[DB] Đã kết nối MySQL ...` là thành công. `--reload` giúp server tự khởi động lại mỗi khi bạn lưu code. Tắt server: `Ctrl + C`.

Kiểm tra:

- http://127.0.0.1:8000/api/health → `{"status":"ok","database":"connected"}`
- http://127.0.0.1:8000/docs → thử trực tiếp mọi API bằng nút **Try it out**
- Thêm 1 item ở `/docs` (hoặc từ frontend), rồi quay lại Workbench chạy `SELECT * FROM app_db.items;` sẽ thấy dòng mới.

## 7. Danh sách API mẫu

| Method | URL | Việc làm | Body (JSON) |
|---|---|---|---|
| GET | `/api/health` | Kiểm tra server + DB | |
| GET | `/api/items` | Danh sách, tìm theo tên `?q=com` | |
| GET | `/api/items/{id}` | Chi tiết | |
| POST | `/api/items` | Thêm mới | `{"name": "Trà đá", "description": "...", "price": 5000}` |
| PUT | `/api/items/{id}` | Sửa (gửi trường nào sửa trường đó) | `{"price": 6000}` |
| DELETE | `/api/items/{id}` | Xoá | |
| GET | `/api/admin/reviews/queue` | Danh sách cửa hàng, CCCD và GPLX đang chờ duyệt (Admin) | |
| PATCH | `/api/admin/reviews/stores/{id}` | Duyệt/từ chối cửa hàng (Admin) | `{"status":"rejected","reason":"Thiếu giấy phép"}` |
| PATCH | `/api/admin/reviews/identity-documents/{id}` | Duyệt/từ chối CCCD khách hàng (Admin) | `{"status":"approved"}` |
| PATCH | `/api/admin/reviews/driver-licenses/{id}` | Duyệt/từ chối GPLX khách hàng (Admin) | `{"status":"rejected","reason":"Ảnh bị mờ"}` |

Các API quản trị yêu cầu đăng nhập bằng tài khoản Admin. `status` nhận `approved` hoặc `rejected`; khi từ chối, `reason` là bắt buộc. Hồ sơ chỉ được xử lý khi đang ở trạng thái chờ duyệt.

Khi lỗi, API trả về JSON dạng `{"detail": "..."}`. Ví dụ: 404 khi không tìm thấy, 422 khi dữ liệu gửi lên sai.

### Dữ liệu demo kiểm duyệt hồ sơ

Để có hồ sơ khách hàng (CCCD/GPLX) và cửa hàng ở đủ trạng thái chờ duyệt, đã duyệt, bị từ chối, mở `sql/seed_review_demo.sql` trong MySQL Workbench và chạy trên schema đã khởi tạo (chọn schema theo `DB_NAME` trong `.env`, mặc định là `app_db`). Script không tạo tài khoản đăng nhập; email và số điện thoại là dữ liệu giả. Các bản ghi có mã `DEMO-` được thêm tối đa một lần.

## 8. Frontend nối với backend thế nào?

- Frontend gọi tới `http://127.0.0.1:8000/api/...` (cấu hình ở `frontend/js/config.js`).
- Trình duyệt chặn web ở địa chỉ khác gọi API nếu backend không cho phép. Đó là **CORS**. Backend đã cho phép bằng `CORS_ORIGINS` trong `.env`:
  - `CORS_ORIGINS=*` cho phép mọi nơi (mặc định, tiện khi học)
  - Khi deploy thật, ghi rõ domain: `CORS_ORIGINS=https://nhom1.example.com`
- Sửa `.env` xong phải **tắt (`Ctrl + C`) và chạy lại** uvicorn.

## 9. Thêm chức năng cho đề tài (vd: bảng `products`)

1. **Tạo bảng trong MySQL:** viết câu `CREATE TABLE products (...)` vào file mới `sql/products.sql`, chạy bằng Workbench như bước 1. Lưu file `.sql` lại để cả nhóm cùng chạy.
2. `app/models/product.py`: copy `item.py`, đổi tên class, `__tablename__ = "products"` và các cột cho **giống bảng vừa tạo**.
3. `app/models/__init__.py`: thêm `from app.models.product import Product`.
4. `app/schemas/product.py`: copy `schemas/item.py`, sửa các trường.
5. `app/crud/product.py`: copy `crud/item.py`, đổi `Item` thành `Product`.
6. `app/routers/products.py`: copy `routers/items.py`, đổi `prefix="/products"`.
7. `app/main.py`: thêm `app.include_router(products.router, prefix="/api")`.
8. Chạy lại server, mở `/docs` sẽ thấy nhóm API **Products**.

> Mẹo: nếu quên bước 1, server cũng tự tạo bảng còn thiếu theo model khi khởi động. Nhưng nó **không sửa** bảng đã có. Muốn thêm/sửa cột, hãy dùng `ALTER TABLE ...` trong Workbench rồi sửa model cho khớp.

## 10. Lỗi hay gặp

| Lỗi | Cách sửa |
|---|---|
| `Access denied for user 'root'@'localhost'` | Sai `DB_PASSWORD` trong `.env`. Dùng đúng mật khẩu đăng nhập Workbench |
| `Can't connect to MySQL server on '127.0.0.1'` | MySQL chưa bật. Windows: mở **Services**, tìm **MySQL80**, bấm **Start**. Hoặc kiểm tra lại `DB_PORT` |
| `Unknown database 'app_db'` | Chưa chạy `sql/init.sql` trong Workbench (bước 1) |
| `ModuleNotFoundError: No module named 'fastapi'` | Chưa kích hoạt `.venv` hoặc chưa `pip install -r requirements.txt` |
| `Error loading ASGI app. Could not import module "app.main"` | Đang đứng sai thư mục. Phải `cd` vào `backend/` rồi mới chạy uvicorn |
| `'python' is not recognized...` / mở ra Microsoft Store | Cài lại Python và tick **Add python.exe to PATH** |
| Cổng 8000 đã bị dùng | `uvicorn app.main:app --reload --port 8001`, nhớ sửa `frontend/js/config.js` theo |
| Tiếng Việt bị lỗi font trong DB | Database/bảng phải là `utf8mb4`. Tạo bằng `sql/init.sql` là đúng sẵn |

## 11. (Không bắt buộc) Chạy MySQL bằng Docker

Chỉ dành cho bạn nào đã biết Docker và không muốn cài MySQL. Trong `backend/` chạy `docker compose up -d`: MySQL chạy ở cổng **3307**, tự tạo bảng từ `sql/init.sql`. Khi đó sửa `.env` thành `DB_PORT=3307`, `DB_USER=app_user`, `DB_PASSWORD=app_password`.

## 12. Runbook eKYC Provider (Face_check_Fix)

### 12.1. Chế độ

| `KYC_FACE_PROVIDER` | Hành vi | Dùng khi |
|---|---|---|
| `manual` (mặc định) | Không chấm điểm, admin duyệt | Production, chưa có hợp đồng |
| `mock` | Điểm cố định `KYC_MOCK_SCORE` | Test/demo cũ |
| `vendor` | Khung legacy, chưa gọi mạng | Giữ tương thích |
| `vendor_http` | Gọi hợp đồng trung lập qua HTTP | Demo local hoặc khi đã có lớp ánh xạ riêng |
| `local_ml` | Chạy mô hình ONNX có sẵn trong tiến trình backend | Chấm điểm miễn phí, không gửi ảnh ra ngoài |

`vendor_http` **fail-closed**: thiếu URL/khóa, adapter không tồn tại, hoặc URL không phải localhost mà `KYC_VENDOR_DATA_SHARING_CONFIRMED=false` thì tự rơi về `manual`, gắn cờ cho admin, không làm sập server. `local_ml` cũng **fail-closed**: thiếu dependency, file model, hash không khớp hoặc cấu hình sai thì rơi về `manual`.

### 12.2. Demo local không tốn phí

Terminal 1 — chạy nhà cung cấp giả từ **thư mục gốc repo** (đứng trong `tools/fake_ekyc_vendor` và dùng `app:app` sẽ import nhầm module `app.py` thay vì package backend):

```bash
.venv/bin/python -m uvicorn tools.fake_ekyc_vendor.app:app --host 127.0.0.1 --port 8791
curl -fsS -H 'X-API-Key: fake-local-key' http://127.0.0.1:8791/health
```

Terminal 2 — cấu hình `backend/.env` rồi chạy backend:

```bash
KYC_FACE_PROVIDER=vendor_http
KYC_VENDOR_BASE_URL=http://127.0.0.1:8791
KYC_VENDOR_API_KEY=fake-local-key
KYC_VENDOR_ADAPTER=neutral_json
KYC_VENDOR_DATA_SHARING_CONFIRMED=false
```

```bash
cd backend
../.venv/bin/python -m uvicorn app.main:app --reload
```

Mở `frontend/profile.html`, hoàn tất eKYC. Vào tab admin **Hồ sơ khách hàng**: sẽ thấy nhãn **MÔ PHỎNG**, tên provider, điểm máy, cờ, `trace_id`; có thể bấm **Chạy lại so khớp eKYC** để gọi lại vendor. Nút **Xem trạng thái provider eKYC** hiển thị circuit/metrics từ `GET /api/admin/kyc/provider-status` (không trả khóa API).

Đổi kịch bản lỗi bằng cách khởi động lại fake vendor với `FAKE_EKYC_SCENARIO=timeout` (hoặc `error_500`, `rate_limited`, `quota_exceeded`, `malformed`), rồi nộp hồ sơ mới. Admin sẽ thấy cờ fallback; hồ sơ vẫn **chờ duyệt**, không tự động từ chối.

### 12.3. Demo local_ml không tốn phí, không tải mạng

Cài dependency tùy chọn chỉ khi dùng (KHÔNG nằm trong `requirements.txt` mặc định):

```bash
cd backend
../.venv/bin/pip install -r requirements-kyc-ml.txt
```

Chuẩn bị file mô hình ONNX có sẵn trên máy (ví dụ mô hình embedding khuôn mặt mã nguồn mở) và lấy SHA-256 bằng `shasum -a 256 /duong/dan/model.onnx` trên macOS hoặc `sha256sum /duong/dan/model.onnx` trên Linux. Không có khóa tải xuống hay URL model; provider từ chối mọi đường dẫn dạng `http://`, `https://`, `file://`, `data:`.

```bash
KYC_FACE_PROVIDER=local_ml
KYC_LOCAL_BACKEND=onnx
KYC_LOCAL_MODEL_PATH=/duong/dan/model.onnx
KYC_LOCAL_MODEL_SHA256=<64 ky tu hex>
KYC_LOCAL_MODEL_NAME=arcface-local-v1
KYC_LOCAL_INPUT_LAYOUT=nchw
KYC_LOCAL_INPUT_RANGE=minus1_1
KYC_LOCAL_INPUT_SIZE=112
```

Restart backend rồi hoàn tất eKYC. Hàng đợi admin hiện `local_ml`, điểm máy, cờ `local_score_uncalibrated` và trace bắt đầu bằng chuỗi hex do local sinh; **không** có nhãn MÔ PHỎNG. Mô hình chỉ hỗ trợ so khớp ảnh, không thay thế liveness: cờ `local_liveness_not_supported` luôn xuất hiện. Thiếu dependency/model hay sai hash thì provider về `manual`, hồ sơ vẫn `SUBMITTED` chờ admin.

### 12.4. Ý nghĩa cờ trong hàng đợi

| Cờ | Ý nghĩa |
|---|---|
| `vendor_simulated` | Kết quả đến từ nhà cung cấp giả; không phải chống giả mạo thật |
| `vendor_no_score` | Vendor không trả điểm; admin tự đối chiếu ảnh |
| `vendor_quality_*`, `vendor_reason_*` | Flag do vendor báo, đã lọc chỉ còn `[a-z0-9_]` |
| `vendor_unavailable`, `vendor_bad_response`, `vendor_rate_limited` | Lỗi vendor; đã fallback manual |
| `vendor_sharing_not_confirmed` | URL ngoài localhost nhưng chưa xác nhận chia sẻ; không gửi ảnh |
| `vendor_config_incomplete`, `vendor_config_invalid` | Thiếu/sai cấu hình; không gửi ảnh |
| `local_config_incomplete`, `local_config_invalid`, `local_model_unavailable` | Thiếu/sai cấu hình local; không chấm điểm |
| `local_dependency_missing`, `local_model_missing`, `local_model_hash_mismatch`, `local_model_invalid` | Dependency/model local không dùng được; đã fallback manual |
| `local_no_face`, `local_multiple_faces`, `local_score_uncalibrated` | Kết quả so khớp local chỉ mang tính tham khảo |
| `local_liveness_not_supported`, `local_scorer_error`, `local_no_score` | Không có liveness/scorer lỗi/không có điểm; admin tự quyết |
| `admin_reverify` | Admin đã yêu cầu chạy lại so khớp |

### 12.5. Dừng khẩn cấp và giới hạn

- Đổi `KYC_FACE_PROVIDER=manual` rồi restart backend là công tắt dừng ngay mọi chấm điểm tự động (vendor và local). Không cần xóa dữ liệu hay sửa DB.
- Circuit breaker lưu **trong bộ nhớ từng tiến trình**; chạy nhiều worker thì mỗi worker có bộ đếm riêng. Công tắt ở `.env` vẫn có hiệu lực toàn hệ thống sau restart.
- Chỉ bật `KYC_VENDOR_DATA_SHARING_CONFIRMED=true` khi phiên bản đồng ý đã nêu rõ bên xử lý thứ ba. Xem `docs/TASK_BONUS_FACECHECK-ekyc-privacy.md`.
- Các cột `vendor_trace_id`, `vendor_simulated`, `vendor_fallback_reason` được `auto_migration.py` bổ sung khi khởi động nếu DB cũ thiếu.

### 12.6. Test

```bash
cd backend
../.venv/bin/python -m pytest tests/test_ekyc_vendor_flow.py tests/test_ekyc_fake_vendor.py tests/test_kyc_provider.py tests/test_kyc_config.py -q
```
