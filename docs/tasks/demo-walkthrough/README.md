# Demo core lặp lại được — DEMO-04 / issue #126

Hướng dẫn dùng các persona hư cấu **đã có**, không tạo lại manifest 42 tài khoản.
Nguồn chuẩn là [base seed](../demo-seed.md), [core-v1](../demo-scenarios.md),
[`dataset.json`](../../../src/backend/app/demo/dataset.json) và
[`scenarios.json`](../../../src/backend/app/demo/scenarios.json).
Mật khẩu được người vận hành chuyển riêng; không có mật khẩu mặc định trong tài liệu.

Điểm tích hợp khi biên soạn: `develop 9cb5c60724266c9c6cf1a8f43c13b5e146ab6bfe`,
sau PR #154. Schema hiện tại là `20261211_1200_faculty_routing`.
Hướng dẫn core không yêu cầu component `routing-v1` hay intake BIZ-04. Tuy nhiên,
bản runtime hiện tại kiểm tra BIZ-03 khi đặt/đề xuất/chấp nhận lịch mới: ADMIN phải
cấp phân công tường minh trước các bước đó. Seed lịch sử không cấp quyền tư vấn.
Trên bản trước BIZ-03, bỏ riêng bước phân công chuẩn hóa; các luồng core vẫn giữ
nguyên quy tắc và persona. Không đổi schema pin hay tắt kiểm tra quyền để chạy demo.

## Tám persona đại diện

Trạng thái dưới đây chỉ đúng **ngay sau provision/reset thành công**, trước thao tác
demo khác. Đọc quota hiện tại là **Q** từ cấu hình; `3` chỉ là mặc định seed.
Tất cả email trong bảng thuộc miền `.invalid`, không phải tài khoản sinh viên thật.

| Persona / vai trò                      | Email đăng nhập công khai của demo  | Trạng thái core ban đầu và kết quả mong đợi                                                                             |
| -------------------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Nguyễn Minh Khuê — ADMIN A             | `khue.nguyen@demo.example.invalid`  | Quản lý tài khoản, danh mục và cấu hình; không có quyền xem nội dung tư vấn riêng.                                      |
| Trần Quốc Bảo — ADMIN B                | `bao.tran@demo.example.invalid`     | Cùng đọc một phiên bản với A để tái hiện xung đột cập nhật; bản ghi mới của A không bị ghi đè.                          |
| Lê Thu Hà — STAFF A                    | `ha.le@demo.example.invalid`        | Tiếp nhận CAREER_INTERNSHIP/GENERAL_ADVICE; xem lịch được giao, gửi đề xuất và ghi kết quả khi đủ điều kiện thời gian.  |
| Võ Ngọc Lan — STAFF B                  | `lan.vo@demo.example.invalid`       | Tiếp nhận THESIS_RESEARCH; GENERAL_ADVICE có liên kết ngừng nhận từ core. Không được sửa lịch của Hà.                   |
| Nguyễn An Nhiên — STUDENT mới          | `nhien.nguyen@demo.example.invalid` | Hồ sơ có đủ trường, lịch hẹn ban đầu rỗng; đặt lịch mới sau khi ADMIN cấp đúng phân công.                               |
| Trần Khánh Linh — STUDENT có lịch sử   | `linh.tran@demo.example.invalid`    | Năm lịch gồm UPCOMING, COMPLETED, CANCELLED, NO_SHOW; `history-research` có đề xuất ACCEPTED; inbox có mục đã/chưa đọc. |
| Lê Nhật Minh — STUDENT hết quota       | `minh.le@demo.example.invalid`      | Có đúng Q lịch chiếm chỗ; một giờ khác thực sự trống vẫn bị `BOOKING_QUOTA_EXCEEDED`, không tạo lịch/thông báo mới.     |
| Phạm Thảo Vy — STUDENT chủ sở hữu khác | `vy.pham@demo.example.invalid`      | Xem được `foreign-upcoming`; Nhiên truy cập cùng lịch nhận 404 như ID không tồn tại.                                    |

Các UUID lấy từ receipt core hoặc response API, không sao chép ID từ một lần chạy
khác. `history-upcoming` thuộc Linh/Hà; `foreign-upcoming` thuộc Vy/Trúc, nên hai
STAFF đại diện **không** được thao tác lịch của Vy. Đây là kiểm tra phân quyền,
không phải thiếu dữ liệu để tự đổi người phụ trách.

## Điều kiện và thứ tự chạy

Bắt đầu với [chuẩn bị, fresh provision và readiness](startup.md).
Sau đó làm [phân công tối thiểu và các bước STUDENT](student.md).
Chọn riêng [nhánh STAFF, proposal, hết hạn và kết quả](staff.md).
Chạy [ADMIN và xung đột cập nhật](admin.md) sau kiểm tra baseline.
Lặp lại bằng [reset, phục hồi và cleanup có ownership](reset-and-recovery.md).
Người chạy độc lập dùng [checklist lệnh/kết quả và corrections](independent-checklist.md).

- Dùng target demo cô lập, có [chứng cứ sở hữu độc lập](../demo-reset.md). Không
  chạy reset trên `prl`, target chia sẻ, production, database test/load/drill.
- Dùng browser profile/context riêng cho từng vai trò. Không đăng nhập hai ADMIN
  trong hai tab dùng chung cookie rồi coi đó là hai phiên độc lập.
- Đọc nguồn/config/schema, receipt và quota trước khi ghi kết quả. Mỗi nhánh
  chấp nhận/từ chối/hết hạn/hủy là một ý định riêng, không dùng lại một lịch đã
  kết thúc để mong thực hiện nhánh khác.
- Hoàn tất kiểm tra trạng thái ban đầu và quota **trước** khi thay cấu hình.
  Muốn lặp từ đầu, chạy đúng quy trình reset ngoại tuyến; chạy lại seed không reset.
- Chỉ chỉnh tài khoản và purpose đã thuộc manifest core. Tạo tài khoản/purpose
  ngoài manifest làm reset từ chối dữ liệu lạ; không xóa thủ công để ép reset qua.

## Ranh giới nghiệm thu

Các thao tác trên target là buổi demo chức năng, không phải phép đo SLO hay diễn
tập phục hồi production. Dùng lại [load #53](../reproducible-booking-load.md) và
[runbook vận hành](../observability-runbook.md); #54 vẫn do Hải phụ trách. Không
mở rộng sang backlog F01–F15 hoặc điều tra telemetry được ghi là deferred trong issue.

Một người khác phải thực hiện lại hướng dẫn trên target mới được phép và ghi
checklist thực tế trước khi nghiệm thu độc lập. Kết quả kiểm thử tự động của tác giả
không được ghi thay cho xác nhận của thành viên đó.

[Bằng chứng lab tác giả và trạng thái xác nhận độc lập](../../evidence/issue-126/README.md)
được ghi tách riêng; không dùng một kết quả seed/CI cũ thay cho lần chạy mới.
