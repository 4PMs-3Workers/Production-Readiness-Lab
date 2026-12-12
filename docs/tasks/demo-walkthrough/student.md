# Sinh viên: phân công tối thiểu, đặt lịch, quota và quyền riêng tư

Điều kiện: đã [provision và kiểm tra runtime](startup.md), chưa thay cấu hình hay
thực hiện nhánh demo khác. Dùng [bốn STUDENT đã chọn](README.md), đúng credential
được cấp riêng; không tạo thêm người dùng để minh họa.

## S0 — Chuẩn bị quyền tư vấn trên develop hiện tại

Trên bản trước BIZ-03, bỏ riêng S0. Trên bản hiện tại, đăng nhập ADMIN A, mở
`/admin/routing` (**Khoa và phân công tư vấn**):

1. Tạo một khoa hư cấu riêng cho walkthrough, mã `DEMO_CORE_UNIT`, và một ngành
   thuộc khoa đó, mã `DEMO_CORE_SPECIALTY`. Ghi ID trả về; code/quan hệ thuộc khoa
   là khóa ổn định. Không suy ra quyền từ tên khoa/ngành văn bản trong hồ sơ cũ.
2. Trong **Phân công tài khoản**, chọn lần lượt Nhiên, Linh, Minh, Vy và cấp chính
   xác cặp khoa/ngành vừa review. Chọn đúng email/persona trước khi lưu. Trường
   thông tin hồ sơ cũ không phải bản ghi phân công chuẩn hóa.
3. Chọn STAFF Hà: cấp membership khoa và scope đúng khoa/ngành cho
   `CAREER_INTERNSHIP`. Chọn STAFF Lan: cấp membership/scope tương tự cho
   `THESIS_RESEARCH`. Chỉ hai scope này đủ cho các nhánh mới của walkthrough;
   không cấp toàn trường, khoa khác hay tất cả purpose theo suy đoán.
4. Lưu từng thay đổi bằng revision hiện tại; nếu xung đột, tải bản mới và review
   lại. Không mở hai editor rồi gửi lại dữ liệu cũ với revision mới tự thay.
5. Đăng nhập mỗi STAFF, xem `/staff/profile` là phân công do ADMIN quản lý và
   `/staff/preferences` vẫn nhận purpose tương ứng. Hai liên kết này đã có
   acceptance=true trong core; một liên kết staff-purpose **mới** sẽ không tự bật
   tiếp nhận. GENERAL_ADVICE của Lan vẫn ngừng nhận; không sửa nó để ép demo.

Đây là cấu hình qua giao diện ADMIN bình thường trên lab có quyền, không phải một
component seed mới và không phải minh họa BIZ-03 hai khoa. Nếu target đã được sửa,
đối chiếu phân công hiện có thay vì tạo lại code hoặc ghi đè mù. Reset giữ cấu hình
routing; không kỳ vọng reset xóa hai scope đã cấp. `routing-v1` là lựa chọn riêng,
không được thêm component vào owner proof core đang có.

## S1 — Hồ sơ chỉ đọc và trạng thái ban đầu

Đăng nhập Nhiên tại `/login`, mở `/profile`: tên, email, mã SV, giới tính, khoa,
ngành được hiển thị nhưng không có nút/form tự sửa. Trang `/appointments` ban đầu
rỗng. Không nhầm các trường hồ sơ văn bản với quyền ở S0.

Đổi sang Linh bằng đăng xuất/đăng nhập hoặc browser context riêng:

- `/appointments`: năm lịch ban đầu, bao gồm UPCOMING/COMPLETED/CANCELLED/NO_SHOW.
  Đọc ID trong `receipt.appointments`, không suy ra ID bằng thứ tự danh sách.
- `history-research`: đề xuất đã ACCEPTED là lịch sử đã seed, không phải một lần
  nhấn chấp nhận mới của người đang chạy.
- `/notifications`: có thông báo đã đọc và chưa đọc. Đối chiếu phân trang/lọc,
  không lấy số dòng của một trang làm tổng toàn bộ lịch hoặc inbox.

## S2 — Quota đầy phải bị chặn ở một giờ thật sự trống

1. ADMIN đọc Q hiện tại tại `/admin/booking-settings`; chưa đổi Q trong bước này.
2. Đăng nhập Minh, xem đúng Q lịch UPCOMING/CHANGE_PENDING. Hai trạng thái đều
   chiếm quota trên tất cả ngày, không chỉ ngày đang hiển thị.
3. Nếu wizard cho đi tiếp, vào `/booking`, chọn CAREER_INTERNSHIP, Hà và ngày/giờ từ `receipt.free_slot`
   **nếu availability hiện tại vẫn trả giờ đó**. Nếu đã bị thao tác khác chiếm,
   chọn giờ khác từ availability hoặc reset về baseline, không nhập giờ giả.
4. Một số UI chặn sớm khi đã biết hết quota; ghi đúng thông báo và không coi đó là
   một POST bị server từ chối. Nếu request đặt lịch được gửi, kỳ vọng 409
   `BOOKING_QUOTA_EXCEEDED`, không có lịch/audit/thông báo mới.

Không chọn cùng interval của lịch có sẵn rồi gọi lỗi xung đột là bằng chứng quota.
Không xóa một lịch trực tiếp trong database để làm Minh “mới”. Sau khi Q bị ADMIN
đổi, trạng thái quota-full của Minh có thể không còn đúng; phải đọc Q và số lịch
chiếm chỗ hiện tại hoặc reset để dựng lại quota-sized fixture.

## S3 — Quyền sở hữu khác

Vy xem được `receipt.appointments["foreign-upcoming"]` trong lịch của mình.
Copy **chỉ ID/đường dẫn**, không cookie/token. Trong context Nhiên, mở cùng đường
dẫn `/appointments/<ID>`: kỳ vọng thông báo không tìm thấy/404; một UUID không tồn
tại cũng bị từ chối tương tự. Quay lại Vy vẫn đọc được lịch đó. Hà/Lan không được
thao tác nó vì STAFF được giao là Trúc, không phải hai STAFF đại diện.

ADMIN quản lý tài khoản không đồng nghĩa được đọc nội dung tư vấn của Vy. Khi đổi
tài khoản, trang/draft riêng của tài khoản trước phải mất; không dùng cache cũ làm
bằng chứng người mới có quyền xem.

## S4 — Đặt một lịch mới và kiểm chứng lưu thật

1. Đăng nhập Nhiên; `/appointments` vẫn rỗng nếu chưa chạy nhánh khác. Mở `/booking`.
2. Chọn **Định hướng nghề nghiệp và thực tập** (CAREER_INTERNSHIP), rồi Hà.
   Nếu bản hiện tại báo thiếu hồ sơ chuẩn hóa hoặc không có người phù hợp, sửa
   prerequisite S0 qua ADMIN; không đổi purpose/người khác để che lỗi quyền.
3. Chọn ngày theo múi giờ nghiệp vụ hiển thị và một slot availability còn trống.
   Kiểm tra tên STAFF, purpose, giờ, timezone và duration trước khi xác nhận.
4. Nhấn **Xác nhận đặt lịch** một lần. Kỳ vọng trang chi tiết hiển thị một lịch
   UPCOMING; tải lại `/appointments` và chi tiết vẫn thấy cùng ID và interval.
5. Ghi ID riêng là **A** và giờ gốc. STAFF Hà phải xem được A tại
   `/staff/appointments/<ID>`; Lan không có quyền xem/sửa A.

Một booking mới có một audit và hai thông báo nghiệp vụ (cho hai người tham gia).
Đối chiếu persisted count bằng bài lab tự động, không cấp quyền SQL vận hành cho
ADMIN hoặc thêm API đọc audit riêng để lấy con số trong buổi demo.

Nếu response bị mất, dùng cơ chế phục hồi ý định hiện có trong cùng tab/tài khoản:
giữ key và payload cũ, đọc lại kết quả trước khi tạo ý định mới. Reload/trạng thái
đang chờ không chứng minh commit thất bại. Không nhấn lại bằng một key mới chỉ để
“chắc có lịch”. Một replay đúng không được tạo lịch/audit/thông báo thứ hai.

## S5 — Hộp thư đã/chưa đọc

Sau bước nghiệp vụ, dùng chuông thông báo ở header hoặc mở `/notifications` của
Nhiên và `/staff/notifications` của Hà:

1. Đọc thông báo liên quan A và kiểm tra link mở đúng lịch được cấp quyền.
2. Bật **Chỉ xem thông báo chưa đọc**, ghi tổng/số trang hiện tại.
3. Chọn **Đánh dấu đã đọc** cho một mục. Mục biến khỏi bộ lọc chưa đọc; đổi sang
   tất cả và reload vẫn thấy trạng thái đã đọc. Nếu trang cuối rỗng, dùng phân
   trang phù hợp; không hiểu trang rỗng là chưa từng có thông báo.
4. Khi API xác nhận đã đọc, điều hướng về trang lịch bằng link của thông báo hoặc
   menu rồi đối chiếu chuông ở header và reload. Chuông phải làm mới tổng chưa đọc
   của người hiện tại trên toàn bộ kết quả, không lấy số mục của trang inbox làm
   tổng. Trạng thái đang tải/lỗi không được coi là tổng bằng 0.
5. Đổi sang Vy: không thấy inbox của Nhiên. Một lỗi tải/read không được ghi nhận
   là đã đọc thành công. Không đưa response inbox có nội dung riêng vào evidence.

Chỉ tiếp tục [nhánh STAFF](staff.md) đã chọn trong checklist; không dùng một lịch đã kết thúc
cho nhiều kết quả khác nhau. Kiểm chứng 409 ở server dùng bài lab API được chỉ định
trong biên bản; không sửa DOM hay vô hiệu nút chặn quota của frontend để ép gửi.
