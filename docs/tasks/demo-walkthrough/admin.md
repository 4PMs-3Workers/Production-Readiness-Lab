# ADMIN: tài khoản, danh mục, weekly window, quota và xung đột

Chạy sau các kiểm tra trạng thái ban đầu/quota ở [nhánh STUDENT](student.md).
ADMIN A là Khuê, ADMIN B là Bảo; dùng hai browser context riêng, không hai tab
chung cookie. Ghi giá trị hiện tại trước mọi sửa đổi để khôi phục chính xác.

## A1 — Tài khoản và hồ sơ do ADMIN quản lý

1. A vào `/admin/accounts`, tìm đúng email của Vy. Đọc vai trò STUDENT và các
   trường hồ sơ hư cấu; không sửa email, vai trò hay ID để đổi quyền sở hữu.
2. Sửa một trường hiển thị được phép, ví dụ tên thành `Phạm Thảo Vy — demo`.
   Review trước khi lưu; reload phải thấy thay đổi trên đúng tài khoản.
3. Vy đăng nhập lại, mở `/profile`: trường đã đổi hiển thị, nhưng không có nút
   tự sửa tên/mã SV/email/giới tính/khoa/ngành/vai trò. Sửa hồ sơ văn bản không tự
   tạo hoặc đổi phân công chuẩn hóa; chỉ luồng ADMIN routing cấp eligibility.
4. A khôi phục tên đã ghi trước đó, hoặc để reset phục hồi hồ sơ theo manifest.
   Không tạo người dùng thứ 43 để thử form create trên target core.

Muốn minh họa lifecycle, sau kiểm tra quyền sở hữu có thể soft-delete/restore
chính Vy qua UI có xác nhận: lịch sử được giữ, session cũ không sống lại; active
account đã restore phải đăng nhập mới. Đây là nhánh ghi dữ liệu riêng, cần ghi rõ
và reset trước khi lặp baseline. Không reset password trong buổi ghi hình; nếu
cần chứng minh, người vận hành cung cấp giá trị qua kênh riêng và không đưa nó
vào screenshot/log. Đổi mật khẩu/role/active state có thể thu hồi phiên.

Guard được giữ nguyên: STAFF có lịch chiếm chỗ không được deactive; tài khoản
cuối cùng còn hoạt động của ADMIN/STAFF không được vô hiệu hóa; đổi role có lịch
sử tham chiếu bị chặn. Không chọn thao tác khác để lách guard khi UI báo lỗi.

## A2 — Danh mục nhu cầu đã có

1. A vào `/admin/purposes`, chọn purpose THESIS_RESEARCH **đã có**, ghi code,
   tên, duration, requires-free-text, active và revision hiện tại.
2. Chỉnh tên hiển thị thêm `— demo`, lưu, reload để thấy đúng resource được đổi;
   code/ID không đổi. Khôi phục tên gốc qua UI sau bước này.
3. Nếu minh họa duration/active, giải thích: duration của **lịch cũ** không đổi;
   duration mới chỉ dùng cho booking mới. Purpose inactive bị loại khỏi quyết
   định tư vấn mới, không xóa lịch hoặc staff-purpose history. Khôi phục giá trị
   trước khi chạy lại nhánh booking hay lập kế hoạch reset mới.

Không tạo purpose thứ sáu hoặc sửa stable code để thử xung đột. Core reset chỉ
chấp nhận năm purpose ID/code đã review; không tự xóa dữ liệu ngoài manifest để
reset qua. UI/HTTP lỗi validation vẫn là lỗi, không phải một danh mục rỗng hợp lệ.

## A3 — Weekly window và quota hiện hành

Mở `/admin/booking-settings` (cấu hình đặt lịch; mục `/admin/service-hours` dùng
cùng cấu hình). Ghi timezone, step, horizon, **Q hiện tại** và toàn bộ weekly windows.

1. Với baseline mặc định, chọn một cửa sổ thứ Hai có đủ khoảng trống, đổi mở cửa
   `08:00:00` thành `08:15:00`, giữ giờ đóng và **toàn bộ cửa sổ còn lại**. Nếu
   target đã dùng giờ khác, chọn điều chỉnh hợp lệ trên giá trị thực thay vì gửi
   ví dụ thay cả cấu hình. Không tạo overlap hay đóng trước/muộn hơn đóng cửa.
2. Review và xác nhận lưu. Reload ở ADMIN và mở lại availability bằng STUDENT:
   giờ bắt đầu ngoài cửa sổ mới không còn chọn được. Lịch cũ tại giờ đã bị loại
   vẫn giữ interval/status/duration; không tự hủy hay dời lịch.
3. Khôi phục windows gốc qua UI. Dùng timezone hiển thị từ server, không tự đổi
   giờ local/UTC của lịch đã lưu hoặc lược bỏ giây có nghĩa.
4. Minh họa đổi quota ở A4; không hard-code thông báo “tối đa ba lịch”. Sau đổi Q,
   reload STUDENT trước quyết định mới. Hạ Q không hủy lịch hiện có; booking mới
   bị chặn cho đến khi số lịch chiếm chỗ thấp hơn Q. Không hạ về 0.

Reset giữ nguyên policy/windows/quota hợp lệ. Nếu muốn baseline gốc, khôi phục qua
ADMIN trước khi dừng services rồi preview. Một cấu hình hợp lệ của ứng dụng có thể
không đủ sức chứa fixture core 30–50 lịch; preview phải từ chối thay vì tự giảm Q.

## A4 — Hai ADMIN sửa cạnh tranh, không ghi đè bản mới

Chọn Q nhỏ còn phù hợp fixture (baseline mặc định Q=3). A và B cùng mở cấu hình
đặt lịch ở **hai context riêng**, ghi cùng `updated_at` ban đầu ở biên bản riêng tư.

| Bước | Thao tác                                                                | Kết quả cần quan sát                                                                        |
| ---- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| 1    | A đổi Q thành Q+1, giữ nguyên mọi field/window khác, review và xác nhận | Lưu thành công; reload đọc Q+1 và revision mới. Lịch cũ giữ nguyên.                         |
| 2    | B không reload, đổi Q thành Q+2 với context cũ và xác nhận              | `409 BOOKING_CONFIGURATION_VERSION_CONFLICT`/thông báo xung đột; Q+1 của A không bị ghi đè. |
| 3    | B tải bản hiện tại, so sánh Q+1 với bản nháp trước khi chỉnh tiếp       | UI không tự thay token rồi gửi lại Q+2. Chỉ thao tác mới sau review mới được ghi.           |
| 4    | A/B đọc revision hiện tại, khôi phục Q ban đầu bằng một ý định mới      | Reload xác nhận Q gốc; ghi cấu hình cuối dùng cho reset/lần demo sau.                       |

Một request stale có **cùng** trạng thái cuối với server có thể là no-op thành công,
không phải conflict. Vì vậy Q+2 ở bước 2 phải khác Q+1, không nhấn lưu lại chính
giá trị của A rồi kết luận stale-write guard hỏng. Nếu UI chặn trước POST vì đã
phát hiện session/context đổi, ghi đúng kết quả đó; không sửa request bằng DevTools.

Có thể làm tương tự trên **một tài khoản/purpose đã có**: cùng đọc revision, A đổi
tên, B gửi tên khác với revision cũ; kỳ vọng `ACCOUNT_VERSION_CONFLICT` hoặc
`PURPOSE_VERSION_CONFLICT`. Giữ microseconds của revision; không tự dựng timestamp.

## A5 — Mất response hoặc lỗi dependency

Nếu UI báo chưa rõ kết quả, đừng đánh dấu thao tác là thất bại đã rollback. Dùng
luồng tải hiện trạng/recovery của resource, kiểm tra đúng ID và so sánh giá trị
trước khi xác nhận ý định mới. Không spam save, không tự resend mật khẩu, không
đổi idempotency key của một ý định chưa rõ kết quả. Bằng chứng tối thiểu là kết
quả đã đọc lại, HTTP/error code đã lọc bí mật và trường nào thực sự thay đổi.

Kết thúc nhánh ADMIN bằng cấu hình cuối đã đối chiếu. Muốn chạy lại core từ đầu,
đóng ingress và dừng/drain toàn bộ API/worker trước khi preview reset; hai browser
đăng xuất hay frontend tạm dừng không thay thế bước maintenance.
