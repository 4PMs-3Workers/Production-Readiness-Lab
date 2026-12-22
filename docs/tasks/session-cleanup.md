# OPS-01 · Dọn phiên đăng nhập cũ (#163)

**Trạng thái** — công cụ chạy một lần, mặc định chỉ đọc. Chưa có quyết định về thời hạn lưu, chủ chính sách và lịch chạy thực tế. Chưa cấp quyền mới cho ứng dụng. Không có lịch tự động, thay đổi migration, API hoặc worker. Tách khỏi #150.

## Xem trước

Từ thư mục gốc, dùng môi trường Python backend của chính checkout. Cấp `SESSION_CLEANUP_DATABASE_URL` qua kho bí mật của quy trình vận hành. Dùng URL mysql+asyncmy trỏ rõ schema, không có query string, qua kết nối được bảo vệ. Không dùng biến kết nối của ứng dụng làm giá trị dự phòng. Tài khoản xem trước chỉ cần SELECT trên id, expires_at và revoked_at của bảng sessions.

```sh
python -m tools.scripts.session_cleanup
python -m tools.scripts.session_cleanup --preview-days 30
```

Lệnh đầu trả total, expired, revoked và elapsed_ms. Một hàng có thể vừa hết hạn vừa bị thu hồi, vì vậy không cộng hai số. Lệnh thứ hai thêm eligible theo giả định 30 ngày để phân tích. Ví dụ này không phê duyệt thời hạn lưu. Cả hai lệnh không có đường ghi vào bảng. Kiểm kê đọc toàn bảng, có thời hạn 60 giây. Tránh giờ tải cao.

## Quy tắc đề xuất cần chủ chính sách xác nhận

- Lấy UTC_TIMESTAMP(6) từ MySQL một lần mỗi lượt. Mốc lưu là giờ này trừ số ngày lưu, mỗi ngày 24 giờ. Phiên chỉ đủ điều kiện khi expires_at nhỏ hơn mốc và revoked_at để trống hoặc cũng nhỏ hơn mốc. Giữ hàng bằng đúng mốc.
- Nếu phiên bị thu hồi sớm, vẫn giữ đến khi hết hạn tự nhiên và qua thời gian lưu. Nếu bị thu hồi sau hạn, tính từ lúc thu hồi. Quy tắc thận trọng này áp dụng cả khi chạy xem trước. Không thay đổi thời điểm mất quyền đăng nhập.
- Chỉ xử lý sessions. Không thay đổi tài khoản, lịch, audit, thông báo, nội dung tư vấn hay thời hạn đăng nhập. Nếu cần ngoại lệ theo đối tượng hoặc yêu cầu bảo toàn dữ liệu, dừng kích hoạt đến khi có quy tắc tương ứng.

## Điều kiện trước khi cho phép ghi

1. Người chịu trách nhiệm dữ liệu và vận hành xác nhận thời hạn, ngoại lệ, quy tắc trên, lịch, ngưỡng cảnh báo và quy trình khôi phục. Kiểm tra lịch bên ngoài repo để tránh chạy trùng. Đối chiếu bản sao lưu và thử khôi phục trên schema riêng.
2. Dùng tài khoản bảo trì riêng với SELECT (id, expires_at, revoked_at) và DELETE chỉ trên bảng sessions của schema đích. Không cấp quyền toàn schema, quyền đọc token_hash hay quyền DELETE cho prl_runtime. Kiểm tra SHOW GRANTS và danh tính máy chủ trên kết nối quản trị. Dùng tài khoản đọc riêng cho công việc kiểm kê thường xuyên.
3. Chủ chính sách duyệt tệp JSON UTF-8 ngoài repo, tối đa 8 KiB. Mọi trường dưới đây đều bắt buộc. Đây là dữ liệu minh họa cho lab.

```json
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
```

4. Ghim SHA-256 của đúng các byte đã duyệt trong biến được bảo vệ `SESSION_CLEANUP_APPROVED_SHA256`. Tách quyền phê duyệt cấu hình khỏi quyền chạy. Không tự tính rồi gán hash trong lệnh chạy. Hash chỉ ràng buộc phiên bản tệp, không xác thực người duyệt. Giữ cấu hình ở vị trí chỉ đọc đối với tiến trình. Biến chứa URL, mật khẩu, tệp chính sách, dữ liệu phiên và kết quả SQL thô không được đưa vào log hoặc PR.
5. Chế độ ghi yêu cầu đồng thời hai đối số `--execute` và `--policy PATH`, không nhận `--preview-days`. Lệnh kiểm tra hash, schema, UUID máy chủ và tên tài khoản MySQL qua CURRENT_USER(). Tài khoản có tên prl_session_cleanup hoặc thêm dấu gạch dưới và 1–12 ký tự chữ thường ASCII hoặc số. Ràng buộc host ở phía cấp quyền MySQL.
6. Giới hạn kỹ thuật gồm 1–3650 ngày, 1–500 hàng/lô, 1–10.000 hàng được chọn/lượt và 1–120 giây/lượt. Không có giá trị ghi mặc định. Không vượt giới hạn nếu một hàng vừa được thu hồi giữa lúc đọc và ghi.

## Vận hành và dừng

- Chỉ lập lịch sau phê duyệt. Có thể thử kiểm kê mỗi ngày ngoài giờ cao điểm trước khi đề xuất ngày giờ ghi cụ thể. Một đích ghi duy nhất cho mỗi schema. Khóa GET_LOCK không chờ trên cùng máy chủ, giữ qua các commit và giải phóng khi đóng kết nối vật lý. Không dùng khóa này để phối hợp nhiều primary.
- Mỗi lô chọn theo expires_at rồi id, kiểm tra lại điều kiện tại DELETE theo khóa chính. Mỗi lô commit riêng. Chờ khóa tối đa 2 giây, có deadline toàn lượt. Khi hết giờ hoặc mất kết nối trong lúc commit, kiểm kê lại để xác định kết quả. Các lô đã commit vẫn được giữ. Lượt mới tự chọn lại các hàng còn đủ điều kiện.
- Theo dõi mã thoát, status, elapsed_ms, selected, deleted, batches và eligible từ lượt xem trước tiếp theo. Cảnh báo khi mã thoát khác 0, liên tục chạm giới hạn hoặc số tồn tăng. Lỗi trả status failed, không suy ra số đã xóa bằng 0. Điều tra tranh chấp, cấu hình và quyền bằng kênh vận hành riêng.
- Khi cần dừng, tắt lịch ngoài ứng dụng, ngăn khởi chạy mới, ngắt tiến trình đang chạy và xác nhận kết nối đã đóng. Thu hồi phê duyệt và quyền ghi trước khi mở lại. Kiểm kê bằng tài khoản đọc. Nếu nghi xóa sai, khôi phục bản sao lưu trước sự cố sang đích cách ly, đối chiếu số liệu và thời gian. Không đưa phiên cũ trở lại hệ thống đang chạy hoặc làm sống lại phiên đã thu hồi. Chuyển quyết định xử lý cho chủ dữ liệu.
- [Kết quả thử nghiệm bằng dữ liệu giả](../evidence/issue-163/README.md).

## Cách xác định hàng đủ điều kiện

Gọi `C` là thời điểm UTC của máy chủ khi bắt đầu lượt trừ đi thời hạn lưu. Trong bảng dưới, “sau” bao gồm cả thời điểm trong tương lai. Giá trị bằng mốc luôn được giữ. Mọi lô trong một lượt dùng cùng một mốc.

| Hết hạn         | Thu hồi         | Kết quả                                       |
| --------------- | --------------- | --------------------------------------------- |
| Trước C         | Chưa thu hồi    | Đủ điều kiện                                  |
| Trước C         | Trước C         | Đủ điều kiện, bất kể thứ tự hai thời điểm     |
| Trước C         | Bằng hoặc sau C | Giữ vì thời điểm thu hồi còn trong cửa sổ lưu |
| Bằng hoặc sau C | Bất kỳ          | Giữ kể cả khi đã thu hồi từ lâu               |

Ví dụ, nếu mốc là `2026-01-01T00:00:00Z`, phiên chưa thu hồi hết hạn lúc `2026-01-01T06:59:59.999999+07:00` đủ điều kiện. Phiên hết hạn lúc `07:00:00+07:00` cùng ngày được giữ. Không làm tròn theo ngày địa phương.

## Kiểm tra trước khi bàn giao

Chạy từ gốc repository trong môi trường Python backend. Lệnh đầu chỉ dùng SQLite trong bộ nhớ để kiểm tra biểu thức SQL và không cần thông tin kết nối. Lệnh thứ hai cần `MYSQL_TEST_URL` trỏ tới MySQL 8.4 thử nghiệm riêng có quyền tạo schema và tài khoản tạm. Cờ `--require-mysql` khiến bộ kiểm thử báo lỗi nếu thiếu kết nối.

```sh
python -m pytest tests/backend/unit/test_session_cleanup.py -q
python -m pytest tests/backend/integration/test_session_cleanup.py -q --require-mysql
```

Unit test kiểm tra biên thời gian và đầu vào CLI. Dùng bộ MySQL để kiểm chứng giao dịch, quyền, khóa, đăng nhập đồng thời và khôi phục sau lỗi. Xem [kết quả và phạm vi kiểm chứng](../evidence/issue-163/README.md).

## Biên bản nghiệm thu vận hành

Ghi quyết định vào [issue #163](https://github.com/4PMs-3Workers/Production-Readiness-Lab/issues/163) hoặc liên kết tới biên bản được duyệt. Khi chưa có quyết định, chỉ kiểm kê. Bảng dưới là mẫu bàn giao, chưa cấp phép chạy ghi.

| Nội dung         | Cần ghi nhận                                                                                             | Trạng thái                                        |
| ---------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Chính sách       | Người chịu trách nhiệm, ngày duyệt, số ngày lưu, quy tắc UTC, ngoại lệ và yêu cầu bảo toàn               | Chờ duyệt                                         |
| Lịch             | Người vận hành, công cụ, múi giờ, tần suất, kết quả kiểm tra lịch trùng và cách tắt                      | Chờ xác nhận                                      |
| Phân quyền       | Kết quả kiểm tra quyền thực tế kể cả quyền qua vai trò, tài khoản ứng dụng không có DELETE trên sessions | Chờ kiểm tra trên đích                            |
| Giám sát         | Giới hạn từng lượt, ngưỡng tồn đọng, số lượt liên tiếp cần cảnh báo và người nhận                        | Chờ duyệt                                         |
| Dừng và phục hồi | Thời điểm diễn tập, bằng chứng lịch đã dừng, đối chiếu bản khôi phục và người xác nhận                   | Đã thử trong lab, chờ xác nhận với lịch được chọn |

Để kiểm chứng thao tác dừng, dùng dữ liệu giả trên đích cách ly và cùng công cụ lập lịch dự kiến. Đặt giới hạn thấp hơn số hàng đủ điều kiện để lượt đầu còn tồn. Sau lượt đó, tắt lịch và kiểm tra cả hàng đợi lẫn tiến trình đang chạy. Qua thời điểm dự kiến của lượt kế tiếp, xác nhận không có lần chạy mới và tổng số hàng không đổi. Dùng bản sao lưu trước lượt đầu để khôi phục sang schema riêng. Đối chiếu tổng số hàng và các nhóm phiên ở cùng mốc UTC. Chỉ lưu số liệu tổng hợp trong biên bản.
