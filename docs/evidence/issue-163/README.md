# OPS-01 · Kiểm chứng cục bộ ngày 20/12/2026

Mã được kiểm tra tại `b767858488b6e64227fdce4ab58ddcc3de855d87`, base develop `214335b48b507708d7914c1f489461e826fcbafa`. [Hướng dẫn vận hành](../../tasks/session-cleanup.md).

Windows, Python 3.12.14, MySQL Community 8.4.11 trên loopback với datadir mới. Mọi dữ liệu đều là dữ liệu giả. Dùng PYTHONPATH của worktree hiện tại, môi trường Python sẵn có và MYSQL_TEST_URL chỉ trỏ tới MySQL thử nghiệm riêng. Các fixture tạo schema ngẫu nhiên, chạy Alembic đến head và dọn schema sau từng ca.

```sh
python -m pytest tests/backend/unit/test_session_cleanup.py tests/backend/integration/test_session_cleanup.py tests/backend/integration/test_auth_endpoints.py tests/backend/integration/test_auth_concurrency.py -q --require-mysql --tb=short --disable-warnings
```

66 ca đạt trong 169,71 giây, không bỏ qua. Trong đó 22 unit và 8 integration cho #163, còn lại 36 ca hồi quy xác thực. Black --check, Ruff check và Pyright 1.1.407 với --pythonpath trỏ tới trình thông dịch của môi trường đã cài đều đạt trên ba tệp Python mới. Đây là kết quả cục bộ, chưa chạy toàn bộ CI.

| Kiểm tra          | Kết quả                                                                                                                                                                        |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| CLI và chính sách | Mặc định chỉ trả số liệu tổng hợp. Từ chối thiếu xác nhận, sai hash, tham số xung đột, giới hạn sai và tài khoản ứng dụng. Lỗi CLI không in lại đầu vào.                       |
| Biên UTC          | Tại mốc cố định, 9 hàng gồm 7 hết hạn, 4 thu hồi, 3 đủ điều kiện. Giữ hai hàng bằng đúng mốc. Sau khi đồng hồ DB tiến qua mốc có 5 hàng đủ điều kiện.                          |
| Chạy lặp          | Giới hạn 2 hàng/lượt cho kết quả lần lượt 2, 2, 1, 0. Phiên đang hoạt động vẫn truy cập được /auth/me. Số lượng users, appointments, audit_events và notifications giữ nguyên. |
| Đồng thời         | Khóa tồn tại qua commit và chặn lượt trùng. Đăng xuất, thu hồi và đăng nhập giữa SELECT và DELETE cho 1 hàng được chọn, 0 hàng bị xóa.                                         |
| Lỗi và ngắt       | Trigger gây lỗi sau DELETE khiến lô rollback. Ngắt sau commit giữ lô đã xong. Hết deadline trước commit hoàn tác lô dở. Lượt mới tiếp tục thành công.                          |
| Phân quyền        | Tài khoản giả lập quyền runtime trên sessions bị từ chối DELETE. Tài khoản bảo trì bị từ chối đọc token_hash hoặc xóa users. Sai UUID máy chủ hoặc tài khoản bị chặn.          |

## Thử truy vấn và khôi phục trên bản sao

Thử riêng trên hai bảng users và sessions tạo từ model, với một tài khoản giả, 10.000 phiên, trong đó 1.000 đã hết hạn 40 ngày và 9.000 còn hạn. Không có phiên thu hồi ở bài đo này. Giả định lưu 30 ngày chỉ dùng cho fixture. Sau ANALYZE TABLE, EXPLAIN truy vấn chọn theo expires_at và id với LIMIT 500 dùng kiểu range qua ix_sessions_expires_at, ước tính 1.000 hàng, Using index condition và Using where.

Tạo bản sao lưu logic trước thử nghiệm bằng mysqldump với --single-transaction và --hex-blob. Dùng tài khoản giới hạn trên bảng sessions, gọi hàm run hai lượt, mỗi lượt một lô 500 hàng. Mỗi lượt chọn và xóa 500 phiên giả trong khoảng 31 ms, bao gồm kết nối. Sau khi nạp bản sao lưu vào schema riêng, đếm được 10.000 hàng ở bản khôi phục và vẫn 9.000 hàng ở schema thử gốc. Đây là phép đo nhỏ tại máy và đối soát số lượng, chưa đánh giá tải triển khai thực tế hay khôi phục toàn hệ thống.

## Chưa nghiệm thu vận hành

Chưa có chủ chính sách, thời gian lưu, ngoại lệ hoặc lịch được phê duyệt. Chưa xác minh scheduler ngoài repository, diễn tập tắt lịch thật hay kiểm tra quyền ở môi trường triển khai. Chưa cài lịch, chưa kết nối dữ liệu thật. Cần review độc lập trước khi hợp nhất. Giữ #163 mở.

## Bổ sung ngày 22/12/2026 · Biên UTC và dừng lịch

### Unit test

Bản kiểm tra `6f9df622a6a08a3218b72e85acd0dadb5c28714f` trên nền develop `b9e71fb40e2c89302a1b762e411e4b52fad294a7`. Python 3.12.14 trên Windows. Chạy trong môi trường backend, với `$python` là đường dẫn tới trình thông dịch đã cài các phụ thuộc.

```powershell
$file = 'tests/backend/unit/test_session_cleanup.py'
& $python -m pytest $file -q
black --check $file
ruff check $file
pyright --pythonpath $python $file
```

32 ca đạt, không bỏ qua. Black và Ruff đạt. Pyright 1.1.407 báo 0 lỗi và 0 cảnh báo phân tích. Worktree không có thư mục .venv riêng nên đã chỉ định trình thông dịch của môi trường backend.

- Thêm một ca từ chối max_rows bằng 0 và chín ca chạy trực tiếp biểu thức eligible trên SQLite trong bộ nhớ. Dữ liệu dùng kiểu UTCDateTime của ứng dụng với đầu vào UTC+7. Mốc so sánh là nửa đêm UTC ngày 01/01/2026. Các ca kiểm tra ngay trước, bằng và ngay sau mốc, bao gồm cả hai thứ tự hết hạn và thu hồi.
- Khi tạm đổi cả hai phép so sánh từ `<` sang `<=` trong bộ nhớ của một tiến trình thử riêng, đúng ba ca bằng mốc thất bại. Sáu ca khác trong nhóm vẫn đạt. Mã chạy thực tế không thay đổi.

### Diễn tập cục bộ trên bản đã merge

Trước khi thêm unit test, chạy lại lệnh pytest bốn tệp ở đầu trang với cờ bổ sung `-x` trên `b9e71fb`. Kết quả 66 ca đạt trong 170,56 giây, không bỏ qua. Kết quả này đã bao gồm 22 unit test cũ.

Trên MySQL 8.4.11 riêng, dùng bảng tối giản với khóa nhị phân, bốn hàng giả và giả định lưu 30 ngày. Sao lưu bằng mysqldump với `--single-transaction`. Lịch thử dùng Python sched trong một tiến trình cục bộ.

| Bước                                                                        | Kết quả quan sát                                                                   |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Xem trước                                                                   | 4 hàng, 2 đủ điều kiện                                                             |
| Chạy một lô giới hạn 1 hàng                                                 | Chọn 1, xóa 1 trong 170 ms kể cả kết nối                                           |
| Hủy lượt thứ hai                                                            | Hàng đợi trống, còn 3 hàng và 1 đủ điều kiện                                       |
| Bỏ hash phê duyệt, sau đó thử riêng với hash hợp lệ nhưng đã thu hồi DELETE | Cả hai lần trả mã 1 và trạng thái failed, vẫn còn 3 hàng                           |
| Khôi phục sang schema khác                                                  | Đủ 4 hàng ban đầu, thời điểm hết hạn và thu hồi của cả 3 hàng còn lại khớp bản sao |

Chưa xác minh lịch hoặc quyền thực tế tại môi trường triển khai. Xem [mẫu biên bản nghiệm thu](../../tasks/session-cleanup.md#biên-bản-nghiệm-thu-vận-hành). Không bật lịch ghi hoặc dùng dữ liệu thật trong diễn tập.
