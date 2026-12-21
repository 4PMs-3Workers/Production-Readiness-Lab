# OPS-01 · Kiểm chứng cục bộ ngày 20/12/2026

Mã được kiểm tra tại `b767858488b6e64227fdce4ab58ddcc3de855d87`, base develop `214335b48b507708d7914c1f489461e826fcbafa`. [Hướng dẫn vận hành](../../tasks/session-cleanup.md).

Windows, Python 3.12.14, MySQL Community 8.4.11 trên loopback với datadir mới. Mọi dữ liệu đều là dữ liệu giả. Dùng PYTHONPATH của worktree hiện tại, môi trường Python sẵn có và MYSQL_TEST_URL chỉ trỏ tới MySQL thử nghiệm riêng. Các fixture tạo schema ngẫu nhiên, chạy Alembic đến head và dọn schema sau từng ca.

~~~sh
python -m pytest tests/backend/unit/test_session_cleanup.py tests/backend/integration/test_session_cleanup.py tests/backend/integration/test_auth_endpoints.py tests/backend/integration/test_auth_concurrency.py -q --require-mysql --tb=short --disable-warnings
~~~

66 ca đạt trong 169,71 giây, không bỏ qua. Trong đó 22 unit và 8 integration cho #163, còn lại 36 ca hồi quy xác thực. Black --check, Ruff check và Pyright 1.1.407 với --pythonpath trỏ tới trình thông dịch của môi trường đã cài đều đạt trên ba tệp Python mới. Đây là kết quả cục bộ, chưa chạy toàn bộ CI.

| Kiểm tra | Kết quả |
|---|---|
| CLI và chính sách | Mặc định chỉ trả số liệu tổng hợp. Từ chối thiếu xác nhận, sai hash, tham số xung đột, giới hạn sai và tài khoản ứng dụng. Lỗi CLI không in lại đầu vào. |
| Biên UTC | Tại mốc cố định, 9 hàng gồm 7 hết hạn, 4 thu hồi, 3 đủ điều kiện. Giữ hai hàng bằng đúng mốc. Sau khi đồng hồ DB tiến qua mốc có 5 hàng đủ điều kiện. |
| Chạy lặp | Giới hạn 2 hàng/lượt cho kết quả lần lượt 2, 2, 1, 0. Phiên đang hoạt động vẫn truy cập được /auth/me. Số lượng users, appointments, audit_events và notifications giữ nguyên. |
| Đồng thời | Khóa tồn tại qua commit và chặn lượt trùng. Đăng xuất, thu hồi và đăng nhập giữa SELECT và DELETE cho 1 hàng được chọn, 0 hàng bị xóa. |
| Lỗi và ngắt | Trigger gây lỗi sau DELETE khiến lô rollback. Ngắt sau commit giữ lô đã xong. Hết deadline trước commit hoàn tác lô dở. Lượt mới tiếp tục thành công. |
| Phân quyền | Tài khoản giả lập quyền runtime trên sessions bị từ chối DELETE. Tài khoản bảo trì bị từ chối đọc token_hash hoặc xóa users. Sai UUID máy chủ hoặc tài khoản bị chặn. |

## Thử truy vấn và khôi phục trên bản sao

Thử riêng trên hai bảng users và sessions tạo từ model, với một tài khoản giả, 10.000 phiên, trong đó 1.000 đã hết hạn 40 ngày và 9.000 còn hạn. Không có phiên thu hồi ở bài đo này. Giả định lưu 30 ngày chỉ dùng cho fixture. Sau ANALYZE TABLE, EXPLAIN truy vấn chọn theo expires_at và id với LIMIT 500 dùng kiểu range qua ix_sessions_expires_at, ước tính 1.000 hàng, Using index condition và Using where.

Tạo bản sao lưu logic trước thử nghiệm bằng mysqldump với --single-transaction và --hex-blob. Dùng tài khoản giới hạn trên bảng sessions, gọi hàm run hai lượt, mỗi lượt một lô 500 hàng. Mỗi lượt chọn và xóa 500 phiên giả trong khoảng 31 ms, bao gồm kết nối. Sau khi nạp bản sao lưu vào schema riêng, đếm được 10.000 hàng ở bản khôi phục và vẫn 9.000 hàng ở schema thử gốc. Đây là phép đo nhỏ tại máy và đối soát số lượng, chưa đánh giá tải triển khai thực tế hay khôi phục toàn hệ thống.

## Chưa nghiệm thu vận hành

Chưa có chủ chính sách, thời gian lưu, ngoại lệ hoặc lịch được phê duyệt. Chưa xác minh scheduler ngoài repository, diễn tập tắt lịch thật hay kiểm tra quyền ở môi trường triển khai. Chưa cài lịch, chưa kết nối dữ liệu thật. Cần review độc lập trước khi hợp nhất. Giữ #163 mở.
