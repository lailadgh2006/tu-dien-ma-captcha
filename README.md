# CBT TTHC Captcha Solver

Chrome Extension (Manifest V3) hỗ trợ tự động nhận diện và điền mã Captcha dạng ảnh bitmap 4 ký tự trên hệ thống tra cứu thủ tục hành chính (`dichvucongcbt.gdt.gov.vn`).

## Tính năng chính
- **Tự động nhận diện & điền mã:** Phân tách 4 vùng ký tự từ ảnh Captcha, chuẩn hóa về ma trận điểm ảnh `16x24` và đối chiếu với bộ mẫu có sẵn để tự động điền vào ô nhập liệu.
- **Hoạt động Offline 100%:** Không gọi API bên ngoài, không tải thư viện nặng, không gửi dữ liệu ra khỏi trình duyệt.
- **Cơ chế tự học bổ sung (Incremental Learning):** Cho phép lưu thêm mẫu ký tự mới trực tiếp trên trình duyệt (`localStorage`) và xuất ra file `templates.js` cố định.

## Cấu trúc thư mục
```text
├── manifest.json    # Cấu hình Chrome Extension (Manifest V3)
├── content.js       # Logic xử lý ảnh bitmap, tách ký tự và tự động điền
├── templates.js     # Bộ dữ liệu vector điểm ảnh mẫu cố định
└── README.md        # Tài liệu hướng dẫn
