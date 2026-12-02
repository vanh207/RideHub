# MediaPipe Tasks Vision

RideHub tự lưu trữ các tệp runtime MediaPipe và model FaceLandmarker để không
gọi CDN lúc chạy. Các tệp nhị phân (`.wasm`, `.task`) không được commit vào Git.

- Gói: `@mediapipe/tasks-vision` phiên bản ghim trong `manifest.json`.
- Giấy phép gói: Apache-2.0. Bản sao giấy phép nằm ở `LICENSE-mediapipe.txt`.
- Model: MediaPipe FaceLandmarker float16 v1, giấy phép Apache-2.0.
- Cách tải: chạy `frontend/scripts/fetch-mediapipe.sh`.
- `manifest.json` chứa URL nguồn, kích thước và SHA-256 để kiểm tra lại.

Việc nhận diện khuôn mặt chỉ chạy trong trình duyệt để hướng dẫn góc chụp.
Kết quả từ trình duyệt không được dùng để tự duyệt hồ sơ; backend vẫn kiểm tra
chuỗi khung và admin là người quyết định cuối cùng.
