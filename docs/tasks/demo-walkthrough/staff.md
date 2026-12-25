# STAFF: đề xuất đổi lịch, quyết định, hủy và kết quả

Bắt đầu từ [S4: lịch A của Nhiên/Hà](student.md#s4--đặt-một-lịch-mới-và-kiểm-chứng-lưu-thật).
Mỗi nhánh dưới đây cần một lịch UPCOMING hợp lệ riêng. Nếu muốn quay lại đúng đầu
nhánh, dùng reset ngoại tuyến hoặc một target mới; không sửa trạng thái/datetime
bằng SQL và không đổi đồng hồ hệ điều hành/server để rút ngắn demo.

## F1 — Tạo đề xuất và giữ nguyên lịch gốc

1. Trong context STAFF Hà, mở A từ `/staff/appointments`, vào chi tiết.
   Context STAFF Lan không được mở hay chỉnh A; ADMIN cũng không được thay vai STAFF.
2. Chọn **Đề xuất đổi lịch**; chọn một giờ khác còn hợp lệ hoặc chỉ thay địa điểm.
   Kiểm tra ngày/giờ, duration đã chụp tại booking, địa điểm và lịch gốc.
3. Chọn **Xem lại đề xuất**, rồi **Xác nhận gửi đề xuất**. Ghi ID proposal và hạn
   phản hồi hiển thị, không chỉ nhìn một toast thành công.
4. Reload ở cả Nhiên và Hà: A có trạng thái CHANGE_PENDING, proposal PENDING;
   interval/địa điểm gốc chưa đổi. Giờ đề nghị chưa được giữ chỗ, giờ gốc vẫn giữ
   chỗ và vẫn tính quota. Cả hai nhận thông báo nghiệp vụ.

Thay một proposal đang chờ bằng **Thay thế đề xuất** là ý định mới: đề xuất cũ thành
SUPERSEDED, chỉ một đề xuất mới còn PENDING. Nếu tab đang cũ, tải context mới và
review lại, không tự đổi version/pending-ID rồi gửi lại. Khi chưa biết request đã
commit chưa, giữ nguyên key/payload để phục hồi; không tạo thêm proposal “dự phòng”.

## F2 — Chấp nhận trước hạn

1. Nhiên mở A, xem rõ lịch gốc, interval/địa điểm đề nghị và hạn phản hồi.
2. Chọn **Chấp nhận đề xuất**, review, rồi **Xác nhận chấp nhận**.
3. Kỳ vọng proposal ACCEPTED; A trở lại UPCOMING và nhận giờ/địa điểm đề nghị.
   Duration vẫn là snapshot của A. Reload cả hai context cho cùng kết quả.
4. Không coi giờ xem trống trước đó là quyền giữ chỗ: server kiểm tra lại xung đột,
   giờ phục vụ và eligibility hiện tại trong transaction. Nếu điều kiện đã thay
   đổi, ghi đúng lỗi; không coi proposal là ACCEPTED và không tự sửa lịch gốc.

Accept cập nhật cùng lịch đang chiếm quota, không tạo thêm lịch và không kiểm tra
lại hạn mức đặt lịch mới. Đầy quota tự nó không phải lý do từ chối accept; lịch
CHANGE_PENDING trở lại UPCOMING vẫn tính là một lịch chiếm quota.

Ở runtime BIZ-03, scope bị thu hồi hoặc hồ sơ thiếu làm quyết định mới bị từ chối;
proposal vẫn PENDING nếu chưa hết hạn. ADMIN có thể khôi phục phân công đã review
hoặc người tham gia dùng luồng từ chối/hủy hiện hữu, không tự chuyển lịch sang STAFF khác.

## F3 — Từ chối là nhánh kết thúc khác

Từ một baseline mới, đặt lịch **B** và gửi proposal như F1. Nhiên chọn **Từ chối
đề xuất**, review và xác nhận. Kỳ vọng proposal DECLINED và **B bị CANCELLED**;
không trở lại UPCOMING ở giờ gốc. Hai bên đọc lại trạng thái và inbox.

Không thử accept tiếp proposal đã DECLINED để mong đổi kết quả cuối; server từ
chối action trái ngược. Một retry đúng của cùng quyết định trả lại kết quả đã lưu,
không tạo thêm audit/thông báo nghiệp vụ.

## F4 — Hết hạn: phân biệt dữ liệu seed và worker chạy thật

| Cách minh họa                                                     | Bằng chứng được phép kết luận                                                                                                                                                            |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Đọc `proposal-expired` trong receipt core                         | Lịch CANCELLED/proposal EXPIRED đã được seed như lịch sử. Chủ sở hữu là Dũng, STAFF là Nam; tám persona không có quyền đóng vai họ. Có thể đối chiếu ở bài lab, không mở lén bằng ADMIN. |
| Một lịch mới của Nhiên/Hà, proposal còn PENDING, chờ hạn hiển thị | Worker đang chạy chuyển proposal sang EXPIRED và lịch sang CANCELLED sau khi tới hạn; ghi thời gian quan sát và trạng thái thực.                                                         |
| Bài kiểm thử worker với fixture/clock được kiểm soát              | Chứng minh transition và side effect trong lab tự động; không chứng minh worker trên deployment demo vừa xử lý proposal đó.                                                              |

Để chạy nhánh live, đặt **C**, tạo đề xuất hợp lệ trước hạn, ghi `expires_at`, giữ
API/worker chạy và không chấp nhận/từ chối/hủy. Hạn là 00:00 của ngày sớm hơn giữa
ngày gốc và ngày đề nghị, theo múi giờ nghiệp vụ; dùng thời điểm server/UI trả về,
không tự tính bằng timezone browser. Có thể phải chờ qua ngày: core không có nút
“expire ngay” và walkthrough không hứa hoàn tất nhánh này trong vài phút.

Sau hạn, reload tới khi thấy EXPIRED/CANCELLED và thông báo tương ứng. Ghi nhận
worker có scan tiến triển; nếu đứng, dùng runbook hiện hữu. Việc đọc chỉ số worker
không thay thế persisted state. Nếu API xử lý hết hạn khi tương tác trước worker,
đừng ghi worker là actor đã được quan sát. System expiry có actor giải quyết NULL,
reason `CHANGE_PROPOSAL_EXPIRED`; một chuyển trạng thái ghi atomically một audit và
hai thông báo nghiệp vụ, không hủy lịch lần hai khi worker quét lại.

## F5 — Hủy do người tham gia

Từ một lịch tương lai còn UPCOMING hoặc CHANGE_PENDING, Nhiên mở chi tiết, chọn
**Hủy lịch** và xác nhận. Kỳ vọng lịch CANCELLED; nếu có proposal PENDING thì nó
thành CANCELLED trong cùng quyết định. Không thay interval lịch sử hoặc xóa lịch.
Quay lại lịch/inbox của Nhiên và Hà để đối chiếu. Một retry đúng không tạo thêm
audit/thông báo; một lỗi/response mất không được tự ghi là hủy đã thành công.

Không dùng lịch đã DECLINED/EXPIRED/COMPLETED/NO_SHOW như một lịch mới để hủy.
Giờ gốc được giải phóng khi cancellation đã commit, không phải ngay lúc mở hộp xác nhận.

## F6 — Hoàn tất và vắng mặt

Hai nhánh cần **hai lịch còn UPCOMING của chính Hà** đã kết thúc thực sự, không có
proposal pending. Có thể dùng `history-upcoming` của Linh/Hà khi tới thời gian,
và một lịch Nhiên/Hà mới cho kết quả còn lại. Không dùng các lịch đã COMPLETED/
NO_SHOW làm mẫu để thử đảo trạng thái cuối.

1. Trước hoặc đúng `ends_at`, nút có thể bị chặn; POST sớm bị
   `409 APPOINTMENT_NOT_ENDED`. Ghi đúng kết quả, không đổi ngày database.
2. Sau khi server time **lớn hơn** `ends_at`, Hà chọn kết quả **Hoàn tất** cho lịch
   thứ nhất và xác nhận. Kỳ vọng COMPLETED, `outcome_at/outcome_by` được lưu;
   student đọc lại cùng trạng thái, thời gian/duration gốc không đổi.
3. Với lịch thứ hai đủ điều kiện tương tự, chọn **Vắng mặt**. Kỳ vọng NO_SHOW;
   đọc lại lịch và inbox của người tham gia. Gửi lại cùng kết quả là no-op; đổi
   sang kết quả trái ngược bị `APPOINTMENT_STATE_CONFLICT`.

Buổi ngắn có thể **đọc** `history-career` COMPLETED và `history-no-show` NO_SHOW
của Linh, nhưng phải ghi đó là lịch sử seed, không đánh dấu đã thực hiện F6 live.
Thông báo kết quả cơ bản đi cùng transaction; thông báo NO_SHOW bổ sung theo
VT-070 là best effort sau response, không được biến thành cam kết luôn gửi bền vững.

Các bài lab worker/outcome trong checklist cung cấp minh chứng tự động mà không
phải chờ giờ thật. Checklist độc lập vẫn phân biệt “đã chạy live”, “đọc seed”,
“lab tự động”, “chưa chạy”; không gộp cả bốn thành một dấu pass.
