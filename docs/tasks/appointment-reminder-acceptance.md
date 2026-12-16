# Ma trận nghiệm thu chức năng · Nhắc lịch trước 15 phút (#169)

Phần bổ sung cho S09 (hộp thư sinh viên), F05 (hộp thư nhân viên) và A06
(quyền riêng tư) trong [ma trận #150 đang review](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/157).
Phạm vi của từng kết quả bên dưới chỉ gồm [cấu hình và bằng chứng lab](../evidence/issue-169/README.md).
Đối chiếu [quy tắc vận hành](appointment-reminders.md) khi chạy lại trên release đích.

| Mã | Thao tác | Kết quả cần quan sát | Kiểm chứng |
| --- | --- | --- | --- |
| S09-R1 / F05-R1 | Đặt một lịch hợp lệ, để worker chạy mà không mở trình duyệt, quan sát DB qua mốc D = giờ hẹn trừ 15 phút | Không tạo sớm. Đúng một tin cho từng người, trong 60 giây sau D | [Đạt trong lab theo giờ thật](../evidence/issue-169/live.json) |
| S09-R2 / F05-R2 | Quét tại D−1µs, D, D+1µs, trước giờ hẹn 1µs, đúng và sau giờ hẹn. Thử qua nửa đêm, năm mới và DST | Cửa sổ UTC đóng bên trái, mở bên phải. Giữ đúng giây và ngày địa phương | Đạt trong lab · Unit và MySQL |
| S09-R3 / F05-R3 | Đặt mới hoặc chấp nhận đổi vào khoảng còn 5 phút | Lượt quét kế tiếp tạo mỗi bên một tin, quét lại không nhân đôi | Đạt trong lab · MySQL |
| S09-R4 / F05-R4 | Quét lại, chạy hai worker cạnh tranh, mất phản hồi commit, đổi trang có giờ trùng, dừng và khởi động lại | Một khóa mỗi người và giờ. Không bỏ đói trang sau. Bắt kịp trong cửa sổ. Đếm lượt quá giờ và không gửi muộn | Đạt trong lab · MySQL và CLI |
| S09-R5 / F05-R5 | Hủy trước mốc hoặc đua với worker. Từ chối, để hết hạn hoặc thử lịch đã hoàn thành, vắng mặt | Bỏ qua lịch không còn hiệu lực. Giữ thông báo nghiệp vụ và lịch sử đã ghi. Rollback nếu tới giờ trong lúc ghi | Đạt trong lab · MySQL |
| S09-R6 / F05-R6 | Đề xuất giờ sớm hơn hoặc muộn hơn rồi chấp nhận trước hoặc sau lượt quét | Chờ duyệt giữ lịch gốc. Sau duyệt bỏ công việc cũ, giữ lịch sử và chỉ nhắc theo giờ mới | Đạt trong lab · MySQL |
| S09-R7 / F05-R7 | Chấp nhận đổi phòng trước hoặc sau nhắc, tải lại hộp thư và mở lịch | Địa điểm hiệu lực, giữ thông báo thay đổi. Không nhân đôi theo phòng | Đạt trong lab · MySQL và API |
| S09-R8 / F05-R8 | Mở chuông ở desktop và mobile bằng từng tài khoản. Lọc, chuyển trang, đánh dấu đọc hai lần, tải lại và theo liên kết | Đếm toàn bộ mục chưa đọc. Trạng thái đọc bền vững và độc lập. Mở đúng lịch hiện tại. Không có nội dung tư vấn trong hộp thư | Đạt trong lab · Trình duyệt và API |
| A06-R1 | Đổi tài khoản hoặc vai trò, thử tài khoản không liên quan, ADMIN, tài khoản bị khóa và ứng viên sai người | Xóa giao diện riêng tư cũ. Không cấp quyền xem lịch, đọc tin người khác hoặc gửi tin tư vấn cho ADMIN | Đạt trong lab · MySQL, component và trình duyệt |
| OPS-R1 | Theo dõi stdout, gây lỗi ghi và dừng khi đang đợi khóa | Có tiến triển, số gửi, trùng, bỏ qua, trễ và lỗi. Không ghi thông tin riêng. Giải phóng khóa, khởi động lại xử lý được | Đạt trong lab · Worker và MySQL |
| OPS-R2 | Đo qua nhiều đợt tải và restart trên release đích đã được phép, kiểm tra log tập trung và xác nhận QA | Đối chiếu mốc tạo từng tin với D hoặc thời điểm đặt sát giờ, không gửi sau khi lịch bắt đầu | Chưa kiểm chứng trên release đích |
