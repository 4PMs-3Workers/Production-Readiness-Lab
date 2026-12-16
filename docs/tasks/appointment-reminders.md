# Nhắc lịch trước 15 phút (#169)

Worker tạo thông báo trong [hộp thư cá nhân](notification-inbox.md) cho sinh viên
đặt lịch và nhân viên phụ trách. Không có email, SMS hay browser push.
Đóng trình duyệt hoặc tắt máy cá nhân không ảnh hưởng khi dịch vụ vẫn chạy trên máy chủ.
Xem [ma trận nghiệm thu](appointment-reminder-acceptance.md) và
[bằng chứng lab](../evidence/issue-169/README.md).

## Khi nào gửi

Đặt `S = appointments.starts_at`, `D = S - 15 phút`. Đồng hồ là
`UTC_TIMESTAMP(6)` của MySQL. Cửa sổ gửi là **D ≤ now < S**. Mục tiêu bình thường
là tạo trong 60 giây từ D hoặc từ lúc đặt hay chấp nhận giờ mới nếu muộn hơn D.
Giờ bắt đầu luôn là hạn chót. Lịch tạo quá sát giờ có thể đã bắt đầu trước lượt quét kế.

| Trạng thái hoặc thay đổi | Hành vi |
| --- | --- |
| `UPCOMING`, `CHANGE_PENDING` | Dùng giờ và phòng đang có hiệu lực. Không lấy trường đề xuất. |
| Chấp nhận giờ mới | Bỏ ứng viên cũ. Quét theo giờ mới kể cả khi đã vào cửa sổ. Giữ lời nhắc từng gửi. |
| Chỉ đổi phòng | Giữ sự kiện đổi phòng, không nhắc lại cùng giờ. Hộp thư đọc phòng hiện tại. |
| Hủy, từ chối hoặc hết hạn dẫn đến hủy | Nếu hủy thắng khóa thì không gửi. Giữ thông báo chuyển trạng thái và mọi lời nhắc đã tạo trước đó. |
| `COMPLETED`, `NO_SHOW`, `CANCELLED` hoặc đã đến giờ | Không gửi, kể cả sau downtime. |
| Tài khoản không còn hoạt động, đã xóa hoặc sai vai trò | Bỏ qua người đó. Chỉ xét lại trong cửa sổ nếu đã đủ quyền. ADMIN không nhận tin tư vấn. |

Hộp thư hiển thị giờ theo múi giờ cấu hình. Khi chưa lấy được cấu hình, giao diện
ghi rõ UTC tạm thời. Tóm tắt cố định nói về loại nhắc, không phải đồng hồ đếm ngược.
Giờ tạo là lịch sử. Giờ hẹn và địa điểm lấy từ lịch hiện tại khi tải lại, kể cả
khi đọc tin cũ. Mở liên kết phải qua API kiểm tra quyền sinh viên hoặc nhân viên
phụ trách. Nội dung tư vấn, thông tin liên lạc và đề xuất riêng không nằm trong tin.

## Ghi an toàn và phục hồi

1. Vòng quét độc lập đọc các lịch đủ trạng thái theo `(starts_at, id)`, lấy tối đa
   `WORKER_BATCH_SIZE` ứng viên và nhìn trước một dòng. Nếu còn trang thì đọc tiếp
   ngay. Khi hết trang, lượt sau bắt đầu lại từ đầu. Mục đến muộn phía trước
   con trỏ được xét ở vòng kế. Không giữ hàng đợi trong trình duyệt.
2. Bỏ qua cặp đã có đủ bản ghi. Với cặp còn thiếu, dùng session riêng, xác minh
   schema, khóa cấu hình SHARE, khóa người dùng theo thứ tự byte UUID, sau đó
   khóa lịch UPDATE. Đọc lại trạng thái, giờ bắt đầu, hai ID, vai trò và quyền
   hiện tại. Ở READ COMMITTED, đọc lại khóa thông báo sau khi đã khóa lịch.
   Đọc giờ DB trước khi ghi và sau flush. Nếu đã đến giờ thì rollback.
3. `app.domain.reminders.reminder_id` dùng UUIDv5 với namespace cố định và chuỗi
   `APPOINTMENT_REMINDER_15M/<appointment UUID>/<recipient UUID>/<UTC ISO 8601>`
   có sáu chữ số phần giây và offset `+00:00`. Khóa chính `notifications.id`
   giữ tính duy nhất cho mỗi người nhận, loại nhắc và giờ của lịch. Giữ nguyên
   namespace, quy cách mã hóa và các hàng đã gửi qua mọi phiên bản. Quay lại
   giờ từng nhắc không tạo bản sao. Đánh dấu đã đọc chỉ cập nhật `read_at`.
4. Ghi các bản còn thiếu cho người có quyền trong cùng transaction. Khi lỗi
   hoặc mất phản hồi commit, vòng sau đọc lại DB. Mỗi lần restart bắt đầu
   quét lại cửa sổ hiện tại. Không phát lại khi đã quá giờ. Không xóa bản ghi
   thông báo hay chỉnh ID thủ công để chạy lại worker.

## Vận hành

Dùng schema `20261212_1200_support` và quyền runtime hiện hành, không cần DDL,
migration hay seed bổ sung. Triển khai API đọc được event và trường
`appointment_location` nullable, sau đó frontend, rồi worker cùng release.
Khi rollback hãy dừng writer mới trước, giữ DB và lịch sử. Reader cũ có thể
chỉ hiển thị tóm tắt chung. Trước khi chạy lại hãy so khớp schema và release.

Chạy `python -m app.worker` liên tục trên máy chủ theo
[hướng dẫn worker](change-proposal-expiry-worker.md). Mặc định 5 giây mỗi
lượt khi không còn trang, tối đa 30 giây giữa các lượt thành công của nhắc lịch
khi không bị nghẽn. Mỗi loại xử lý có giới hạn riêng, mặc định 100 lịch mỗi trang.
`--once` chạy một batch hết hạn rồi một batch nhắc, không đảm bảo đã xử lý hết.
Đảm bảo pool đủ chỗ cho cả hai vòng. Khi discovery lỗi, worker chờ với backoff.
Lỗi schema dừng worker. Lỗi một lịch không chặn các lịch tiếp theo.

Theo dõi đối tượng `reminders` trong stdout JSON của worker, gồm cả heartbeat
và `stopped`. Số liệu cộng dồn theo process, không kèm ID người nhận hay nội dung.

| Trường | Ý nghĩa |
| --- | --- |
| `scans`, `last_scan` | Số trang quét thành công và mốc UTC đọc từ DB. Theo dõi tiến triển riêng với expiry. |
| `due`, `sent`, `deduplicated` | Lượt người nhận trong cửa sổ, số bản ghi xác nhận commit, số đã tồn tại. Quét lặp có thể đếm lại cùng ứng viên. |
| `skipped`, `overdue` | Lượt bỏ qua, gồm cả lượt quá giờ chưa có khóa tương ứng. Một con trỏ riêng đọc tối đa một trang lịch đã đến giờ còn ở trạng thái đủ điều kiện mỗi lượt. |
| `errors` | Lỗi discovery hoặc xử lý. Mất ACK có thể khiến số đã ghi cao hơn số xác nhận. Kiểm tra DB trước khi kết luận mất tin. |
| `max_lag_seconds` | Mức lớn nhất từ D tới `created_at` được xác nhận. Bao gồm cả thời gian trước khi đặt sát giờ. |

Nếu mốc quét ngừng tiến, lỗi tăng, có lịch quá hạn hoặc lag vượt 60 giây, kiểm tra
schema, kết nối, tải, khóa và thời gian xử lý từng trang. Xác minh lúc đặt hoặc
chấp nhận trước khi quy lỗi trễ. Số quá hạn có thể gồm lịch từ trước triển khai
hoặc người không đủ quyền, có thể đếm lại khi restart hoặc có nhiều worker.
Đây là chẩn đoán vận hành, không phải sổ kiểm toán từng lịch. Chỉ số expiry
hiện có không chứng minh lời nhắc đã gửi. Không thu thập token, URL DB,
thông tin người nhận hoặc nội dung tư vấn để chẩn đoán.

Mục tiêu 60 giây áp dụng cho tạo bản ghi trong điều kiện bình thường. Giao dịch
có thể mất thêm thời gian từ lần kiểm tra cuối đến lúc commit hiển thị. Mất dịch vụ,
thiếu kết nối, tranh chấp khóa hay nhiều trang có thể làm lỡ cửa sổ. Giới hạn số
dòng trả về không giới hạn chi phí tìm và sắp xếp trên bảng lớn. Cần đo lại trên
dữ liệu và tải đích. Chuông còn phụ thuộc tab hiển thị, mạng và chu kỳ làm mới.
