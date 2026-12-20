# OPS-01 · Dọn phiên đăng nhập cũ (#163)

**Trạng thái** — công cụ chạy một lần, mặc định chỉ đọc. Chưa có quyết định về thời hạn lưu, chủ chính sách và lịch chạy thực tế. Chưa cấp quyền mới cho ứng dụng. Không có lịch tự động, thay đổi migration, API hoặc worker. Tách khỏi #150.

## Xem trước

Từ thư mục gốc, dùng môi trường Python backend của chính checkout. Cấp `SESSION_CLEANUP_DATABASE_URL` qua kho bí mật của quy trình vận hành. Dùng URL mysql+asyncmy trỏ rõ schema, không có query string, qua kết nối được bảo vệ. Không dùng biến kết nối của ứng dụng làm giá trị dự phòng. Tài khoản xem trước chỉ cần SELECT trên id, expires_at và revoked_at của bảng sessions.

~~~sh
python -m tools.scripts.session_cleanup
python -m tools.scripts.session_cleanup --preview-days 30
~~~

Lệnh đầu trả total, expired, revoked và elapsed_ms. Một hàng có thể vừa hết hạn vừa bị thu hồi, vì vậy không cộng hai số. Lệnh thứ hai thêm eligible theo giả định 30 ngày để phân tích. Ví dụ này không phê duyệt thời hạn lưu. Cả hai lệnh không có đường ghi vào bảng. Kiểm kê đọc toàn bảng, có thời hạn 60 giây. Tránh giờ tải cao.

## Quy tắc đề xuất cần chủ chính sách xác nhận

- Lấy UTC_TIMESTAMP(6) từ MySQL một lần mỗi lượt. Mốc lưu là giờ này trừ số ngày lưu, mỗi ngày 24 giờ. Phiên chỉ đủ điều kiện khi expires_at nhỏ hơn mốc và revoked_at để trống hoặc cũng nhỏ hơn mốc. Giữ hàng bằng đúng mốc.
- Nếu phiên bị thu hồi sớm, vẫn giữ đến khi hết hạn tự nhiên và qua thời gian lưu. Nếu bị thu hồi sau hạn, tính từ lúc thu hồi. Quy tắc thận trọng này áp dụng cả khi chạy xem trước. Không thay đổi thời điểm mất quyền đăng nhập.
- Chỉ xử lý sessions. Không thay đổi tài khoản, lịch, audit, thông báo, nội dung tư vấn hay thời hạn đăng nhập. Nếu cần ngoại lệ theo đối tượng hoặc yêu cầu bảo toàn dữ liệu, dừng kích hoạt đến khi có quy tắc tương ứng.

## Điều kiện trước khi cho phép ghi

1. Người chịu trách nhiệm dữ liệu và vận hành xác nhận thời hạn, ngoại lệ, quy tắc trên, lịch, ngưỡng cảnh báo và quy trình khôi phục. Kiểm tra lịch bên ngoài repo để tránh chạy trùng. Đối chiếu bản sao lưu và thử khôi phục trên schema riêng.
2. Dùng tài khoản bảo trì riêng với SELECT (id, expires_at, revoked_at) và DELETE chỉ trên bảng sessions của schema đích. Không cấp quyền toàn schema, quyền đọc token_hash hay quyền DELETE cho prl_runtime. Kiểm tra SHOW GRANTS và danh tính máy chủ trên kết nối quản trị. Dùng tài khoản đọc riêng cho công việc kiểm kê thường xuyên.
3. Chủ chính sách duyệt tệp JSON UTF-8 ngoài repo, tối đa 8 KiB. Mọi trường dưới đây đều bắt buộc. Đây là dữ liệu minh họa cho lab.

~~~json
{
  "owner": "lab-owner",
  "retention_days": 30,
  "database": "lab_fixture",
  "server_uuid": "00000000-0000-0000-0000-000000000000",
  "account": "prl_session_cleanup",
  "batch_size": 100,
  "max_rows": 500,
  "deadline_seconds": 30
}
~~~

4. Ghim SHA-256 của đúng các byte đã duyệt trong biến được bảo vệ `SESSION_CLEANUP_APPROVED_SHA256`. Tách quyền phê duyệt cấu hình khỏi quyền chạy. Không tự tính rồi gán hash trong lệnh chạy. Hash chỉ ràng buộc phiên bản tệp, không xác thực người duyệt. Giữ cấu hình ở vị trí chỉ đọc đối với tiến trình. Biến chứa URL, mật khẩu, tệp chính sách, dữ liệu phiên và kết quả SQL thô không được đưa vào log hoặc PR.
5. Chế độ ghi yêu cầu đồng thời hai đối số `--execute` và `--policy PATH`, không nhận `--preview-days`. Lệnh kiểm tra hash, schema, UUID máy chủ và tên tài khoản MySQL qua CURRENT_USER(). Tài khoản có tên prl_session_cleanup hoặc thêm dấu gạch dưới và 1–12 ký tự chữ thường ASCII hoặc số. Ràng buộc host ở phía cấp quyền MySQL.
6. Giới hạn kỹ thuật gồm 1–3650 ngày, 1–500 hàng/lô, 1–10.000 hàng được chọn/lượt và 1–120 giây/lượt. Không có giá trị ghi mặc định. Không vượt giới hạn nếu một hàng vừa được thu hồi giữa lúc đọc và ghi.

## Vận hành và dừng

- Chỉ lập lịch sau phê duyệt. Có thể thử kiểm kê mỗi ngày ngoài giờ cao điểm trước khi đề xuất ngày giờ ghi cụ thể. Một đích ghi duy nhất cho mỗi schema. Khóa GET_LOCK không chờ trên cùng máy chủ, giữ qua các commit và giải phóng khi đóng kết nối vật lý. Không dùng khóa này để phối hợp nhiều primary.
- Mỗi lô chọn theo expires_at rồi id, kiểm tra lại điều kiện tại DELETE theo khóa chính. Mỗi lô commit riêng. Chờ khóa tối đa 2 giây, có deadline toàn lượt. Khi hết giờ hoặc mất kết nối trong lúc commit, kiểm kê lại để xác định kết quả. Các lô đã commit vẫn được giữ. Lượt mới tự chọn lại các hàng còn đủ điều kiện.
- Theo dõi mã thoát, status, elapsed_ms, selected, deleted, batches và eligible từ lượt xem trước tiếp theo. Cảnh báo khi mã thoát khác 0, liên tục chạm giới hạn hoặc số tồn tăng. Lỗi trả status failed, không suy ra số đã xóa bằng 0. Điều tra tranh chấp, cấu hình và quyền bằng kênh vận hành riêng.
- Khi cần dừng, tắt lịch ngoài ứng dụng, ngăn khởi chạy mới, ngắt tiến trình đang chạy và xác nhận kết nối đã đóng. Thu hồi phê duyệt và quyền ghi trước khi mở lại. Kiểm kê bằng tài khoản đọc. Nếu nghi xóa sai, khôi phục bản sao lưu trước sự cố sang đích cách ly, đối chiếu số liệu và thời gian. Không đưa phiên cũ trở lại hệ thống đang chạy hoặc làm sống lại phiên đã thu hồi. Chuyển quyết định xử lý cho chủ dữ liệu.
- [Kết quả thử nghiệm bằng dữ liệu giả](../evidence/issue-163/README.md).
