# BIZ-04 · Tiếp nhận và đặt lịch

Refs #125 · [Quyết định D1–D7](support-intake.md) · [Ma trận nghiệm thu](support-intake-acceptance.md) · [HTTP](../api/openapi.yaml)

## Chuẩn bị lab

Dùng điều kiện an toàn, cấu hình mật khẩu và chứng nhận ownership riêng tư của [DEMO-02](demo-reset.md).
Thay hai tham số bên dưới bằng tên UUID mới và đường dẫn ngoài repo. Chỉ dùng máy lab cô lập, database chưa tồn tại.

```powershell
python tools/scripts/provision_demo_target.py --database prl_demo_scenarios_<uuid-hex> --ownership-file <private-owner-file> --with-intake
```

Cờ này đăng ký cả [routing](demo-routing.md) và intake-v1. Bỏ cờ để dùng core độc lập. Không ghép component vào target đã có. Hai đề nghị hư cấu có ID cố định của nhien.nguyen và linh.tran thuộc hai khoa khác nhau. Cả hai ở trạng thái Chờ phân loại. Mỗi lần gửi có một quyết định, receipt, audit và một tin cho từng ADMIN active. Cần ít nhất hai ADMIN. Lấy tên đăng nhập từ dataset và mật khẩu từ nguồn riêng của lab.

Core vẫn dọn các bộ đếm giới hạn và đề nghị tạo qua ứng dụng bằng tài khoản hư cấu trong target đã xác minh. Khi thiếu cờ, reset không tạo hai ví dụ intake. Dữ liệu mang ID dành riêng cho scenario chưa đăng ký vẫn bị từ chối.

Dùng quy trình preview, đối chiếu scope và xác nhận trong DEMO-02 khi cần tái lập lab. Giữ bằng chứng riêng tư và kiểm tra đúng danh sách component. Nếu có participant, receipt, schema hoặc manifest lạ, dừng và kiểm tra nguồn. Không dùng seed để xóa hoặc sửa dữ liệu. Không nhận quyền sở hữu database cũ.

## Walkthrough

1. Mở các phiên độc lập cho hai ADMIN, hai sinh viên và hai cố vấn. Kiểm tra hồ sơ trong routing và chọn cặp nhu cầu, cố vấn đang nhận tư vấn có lịch trống. Kiểm tra trước quota của sinh viên cho bước đặt.
2. Từ đặt lịch thường, chọn **Chưa tìm thấy nhu cầu phù hợp? Gửi đề nghị hỗ trợ**. Đối chiếu khoa, ngành chỉ đọc. Nếu thiếu hồ sơ, liên hệ ADMIN. Gửi tiêu đề và mô tả hư cấu. Xác nhận không phát sinh lịch, giữ chỗ hay tăng quota.
3. A đọc tin mới ở `/admin/notifications`. Số chưa đọc của A giảm một, B giữ nguyên. A theo liên kết yêu cầu bổ sung. Sinh viên gửi lại từ `/support-requests`. B lọc hàng đợi theo khoa, ngành lúc gửi và trạng thái. Kiểm tra hồ sơ hiện tại rồi phân loại. Nếu không có cố vấn, kiểm tra cấu hình #124. Khi báo stale, tải lại và xem xét quyết định mới.
4. Sinh viên khác không xem được chi tiết. Cố vấn được chỉ định chỉ đọc mã, trạng thái và mã nhu cầu. Đổi cố vấn và xác nhận người cũ mất quyền. Chọn **Chọn giờ tư vấn** bằng tài khoản chủ sở hữu. Kiểm tra múi giờ và khoảng thời gian, nhập nội dung tư vấn riêng nếu cần. Đặt và kiểm tra chỉ một lịch liên kết. Khi mất phản hồi, dùng Thử lại với cùng key và payload. Không đổi key để giải quyết commit chưa rõ.
5. Đổi hoặc hủy lịch bằng workflow lịch hiện tại. Đề nghị vẫn Đã đặt lịch. Với hai đề nghị còn mở, thử rút một từ phía sinh viên và đóng một từ phía ADMIN, ghi lý do và kiểm tra lịch sử cùng hộp thư.

## Khi chưa nhận được phản hồi tạo đề nghị

- Nếu còn ở form, chọn **Thử lại**. Nếu đã tải lại hoặc rời trang, mở **Gửi đề nghị hỗ trợ** trong cùng tab và phiên đăng nhập. Kiểm tra danh sách trước. Có thể nhập lại đúng tiêu đề và mô tả để lấy kết quả bằng mã cũ. Nếu nội dung khác với bản đã lưu, API trả `IDEMPOTENCY_CONFLICT`.
- Chỉ chọn **Đã kiểm tra danh sách, bắt đầu đề nghị mới** khi thực sự muốn tạo đề nghị khác. Tab chỉ lưu mã ngẫu nhiên theo tài khoản và phiên trong `sessionStorage`. Nội dung không được lưu. Nếu không ghi được mã thì form không gửi.
- Sau khi đóng tab, xóa dữ liệu trình duyệt hoặc đăng nhập lại, kiểm tra lịch sử của tài khoản gốc trước khi gửi mới. Không chuyển mã giữa các phiên.

## Chuyển tiếp OTHER và xử lý sự cố

- Trước cutover, kiểm kê theo ID và status các lịch OTHER quá khứ, tương lai, đề xuất pending, quota, audit, tin và receipt. Lưu bản sao đã kiểm tra khôi phục. Đối chiếu [ma trận D5](support-intake.md) trước và sau nâng cấp.
- Dừng writer cũ trong cửa sổ chuyển đổi. Kiểm tra Alembic predecessor `20261211_1200_faculty_routing`, nâng đến `20261212_1200_support`. So sánh lại kiểm kê, kiểm tra unique link, khóa ngoại, grants của runtime, route gateway và schema của mọi worker. Chỉ mở ghi khi tất cả reader xử lý được notification có appointment_id null.
- Giữ nguyên mã và lịch sử OTHER. API từ chối đặt mới và phân loại mới vào OTHER. Đề xuất cũ vẫn phải qua các kiểm tra hiện hành khi accept. Replay hợp lệ trả lại receipt gốc. Không đổi purpose hay tự chuyển người.
- Nếu DDL dở dang, ngừng ghi và kiểm tra catalog thực tế vì MySQL có thể commit từng bước. Khi đã có đề nghị, downgrade bị chặn. Ưu tiên sửa tiến. Khôi phục từ bản sao cần quy trình phục hồi riêng và đối soát mọi giao dịch sau mốc sao lưu. Không reset để rollback.
- Báo cáo bằng mã lỗi, request ID kỹ thuật và số lượng. Không thu thập token, cookie, nội dung đề nghị hay tư vấn. Kết quả lab chỉ là bằng chứng chức năng.
