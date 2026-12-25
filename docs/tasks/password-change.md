# Đổi mật khẩu cá nhân

- STUDENT mở **Thông tin sinh viên**, STAFF mở **Hồ sơ cá nhân** để đổi mật khẩu.
- Nhập mật khẩu hiện tại, mật khẩu mới và xác nhận mật khẩu mới. Mật khẩu mới có
  12–1024 ký tự, không chỉ gồm khoảng trắng và phải khác mật khẩu hiện tại.
- `POST /api/v1/auth/password` nhận `current_password` và `new_password`, chỉ sửa tài
  khoản của phiên đăng nhập. API cũng hỗ trợ ADMIN; không nhận ID tài khoản từ client.
- Yêu cầu Origin/Referer hợp lệ và signed CSRF cookie/header; giới hạn số lần thử,
  kích thước JSON, thời gian xử lý và trả `private, no-store` cả khi lỗi.
- Sai mật khẩu hiện tại trả `400 CURRENT_PASSWORD_INVALID`, giữ nguyên mật khẩu và
  các phiên. Lỗi không trả lại mật khẩu đã gửi.
- Thành công trả 204, thay hash, cập nhật revision tài khoản, thu hồi tất cả phiên và
  ghi audit `ACCOUNT_PASSWORD_CHANGED` trong cùng giao dịch. Response xóa cookie;
  UI xóa dữ liệu riêng và chuyển về đăng nhập, hiển thị thông báo thành công.
- Khóa lại tài khoản và phiên sau khi hash để từ chối yêu cầu đã bị thu hồi hoặc
  thay mật khẩu đồng thời. Nếu ghi audit thất bại, rollback cả hash lẫn thu hồi phiên.
- Không tự gửi lại yêu cầu sau lỗi mạng không xác định kết quả. Người dùng kiểm tra
  bằng cách đăng nhập lại; biểu mẫu không lưu mật khẩu vào bộ nhớ trình duyệt.
- Web và APK cấu hình chung `https://husbridge.id.vn` dùng cùng tài khoản và mật khẩu.
  Backend/frontend mới cần được triển khai trước khi chức năng có trên web đang chạy.
