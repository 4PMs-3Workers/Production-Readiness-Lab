# Biên bản chạy độc lập và bàn giao

Đây là mẫu chưa thực hiện, **không phải biên bản pass**. Issue #126 yêu cầu một
thành viên khác tự chạy guide từ target demo mới được phép. Người thực hiện điền
tên/login, thời điểm, lệnh đã chạy, kết quả thực và correction; tác giả/AI không
được tự ký thay. Review/merge chỉ diễn ra sau khi phần xác nhận bắt buộc có chứng cứ.

## I1 — Định danh lần chạy

| Trường                                 | Giá trị người chạy cần ghi                                                                                              |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Người thực hiện độc lập / người review | Chưa có; ghi tên/login của người thực sự chạy.                                                                          |
| Ngày/giờ và timezone                   | Chưa chạy.                                                                                                              |
| PR / HEAD đầy đủ / CI run link         | Dùng `git rev-parse HEAD` và checks của đúng SHA; không lấy kết quả của base cũ.                                        |
| Source/config/schema                   | Schema pin; Git blob hai manifest; phiên bản Python/Node/npm; định danh cấu hình không chứa bí mật.                     |
| Target được phép                       | Đã đối chiếu host/port/database UUID/server UUID/owner ready riêng tư; bản công khai chỉ ghi đã match và mã run hư cấu. |
| Component / receipt                    | Core/core-v1; anchor; manifest/configuration/plan SHA-256 từ receipt tương ứng.                                         |
| Quota / weekly policy                  | Q và timezone/step/horizon/windows thật; cấu hình gốc hay đã chỉnh rõ ràng.                                             |
| Runtime                                | Native loopback theo guide hay deployment được cấp phép; số API/worker, readiness và hai quan sát scan tiến triển.      |

Không đính kèm password, URL database, token/cookie/CSRF, owner secret, nguyên file
owner/plan, clipboard auth hoặc screenshot có dữ liệu thật. Chỉ các email demo
`.invalid` trong manifest được dùng để nhận diện persona.

## I2 — Các bước người khác phải đối chiếu

Mỗi hàng ghi **lệnh/route + thời điểm + expected/actual + correction/evidence link**.
Phân loại kết quả: `LIVE`, `SEEDED_HISTORY`, `AUTOMATED_LAB`, `NOT_RUN`, `FAIL`.
Không đổi `NOT_RUN` thành pass vì đã đọc tài liệu hay thấy CI xanh.

| Mục                      | Kết quả mong đợi                                                             | Actual / correction |
| ------------------------ | ---------------------------------------------------------------------------- | ------------------- |
| Startup 1–3              | Fresh permitted UUID, ready owner, core receipt, replay không DML            | NOT_RUN             |
| Startup 4–5              | API live/ready 200, API mode, worker có scan tăng, đúng target               | NOT_RUN             |
| Đăng nhập tám persona    | 2 ADMIN/2 STAFF/4 STUDENT đúng vai trò; mật khẩu nhận riêng                  | NOT_RUN             |
| S0 trên runtime hiện tại | ADMIN cấp một khoa/ngành và scope CAREER/THESIS; không cần routing component | NOT_RUN             |
| S1 hồ sơ/lịch sử         | Nhiên rỗng/chỉ đọc; Linh năm lịch và handled proposal đúng receipt           | NOT_RUN             |
| S2 quota                 | Q lịch chiếm chỗ; UI chặn hoặc server 409 ở giờ trống, không ghi thêm        | NOT_RUN             |
| S3 khác owner            | Vy đọc foreign-upcoming; Nhiên 404; ADMIN không có quyền tư vấn ngầm         | NOT_RUN             |
| S4 book/replay           | Một ID persisted, UPCOMING, cùng key/payload không thêm bundle               | NOT_RUN             |
| S5 inbox                 | Riêng từng người, lọc/read/reload đúng, không đánh dấu thành công khi lỗi    | NOT_RUN             |
| F1/F2 propose/accept     | Pending giữ giờ gốc; accept mới áp dụng, đúng người/giờ/duration             | NOT_RUN             |
| F3 decline               | Proposal DECLINED, lịch CANCELLED, không trở lại UPCOMING                    | NOT_RUN             |
| F4 expiry                | Ghi rõ live worker, seed history hay controlled lab; EXPIRED/CANCELLED       | NOT_RUN             |
| F5 cancel                | Giải quyết cả pending proposal nếu có; không xóa lịch sử/duplicate bundle    | NOT_RUN             |
| F6 complete/no-show      | Trước/đúng end bị chặn; sau end mới ghi; kết quả cuối không đảo              | NOT_RUN             |
| A1/A2 account/catalog    | Chỉnh đúng resource đã có, profile chỉ đọc, giữ ID/history                   | NOT_RUN             |
| A3 weekly/quota          | Availability mới theo policy; lịch cũ không bị viết lại, Q không hard-code   | NOT_RUN             |
| A4 hai ADMIN             | Hai cookie context, A/B gửi hai giá trị khác nhau; stale version bị chặn     | NOT_RUN             |
| R1–R3 reset              | Stop/drain/fence; preview không mutate; review scope rồi confirm đúng plan   | NOT_RUN             |
| R4 recovery/replay       | Cùng plan phân giải unknown commit; replay không reset hoạt động về sau      | NOT_RUN             |
| R5 sau reset             | Cookie cũ 401, cả ba role login mới, quota/routing giữ, booking smoke thật   | NOT_RUN             |
| Cleanup/boundaries       | Đúng resource offline, proof giữ riêng; không claim #53/#54/SLO mới          | NOT_RUN             |

F4/F6 có thể cần chờ thời gian thật. Có thể chọn đường controlled lab dưới đây
để tái hiện transition mà không đổi clock/database của target demo. Ghi đúng loại
bằng chứng; nếu chỉ đọc lịch đã seed, chưa chứng minh một thao tác live mới.

## I3 — Lệnh kiểm chứng tự động dùng lại

Kích hoạt venv theo [startup](startup.md). Operator cấp `MYSQL_TEST_URL` **riêng tư**
cho server MySQL 8.4 test cô lập có quyền tạo/xóa schema UUID. Không trỏ biến này
vào target demo, production, load, recovery hay drill. Fixture tạo target/schema
riêng và chỉ cleanup tài nguyên nó đã xác nhận tự tạo. Thiếu MySQL phải fail,
không được bỏ cờ `--require-mysql` rồi ghi các test bị skip là pass.

```sh
python -m pytest tests/backend/integration/test_demo_walkthrough.py \
  tests/backend/integration/test_demo_reset_smoke.py \
  tests/backend/integration/test_demo_reset_cli.py \
  tests/backend/integration/test_demo_reset_apply.py \
  tests/backend/integration/test_demo_reset_replay_policy.py \
  tests/backend/integration/test_admin_policy_races.py \
  tests/backend/integration/worker/test_processing.py --require-mysql -q

python -m pytest \
  tests/backend/integration/test_staff_appointment_management.py::test_staff_outcome_requires_time_strictly_after_end_and_is_idempotent \
  tests/backend/integration/test_staff_appointment_management.py::test_staff_outcome_rejects_cancelled_and_pending_change \
  tests/backend/integration/test_staff_appointment_management.py::test_competing_staff_outcomes_commit_one_transition \
  --require-mysql -q
```

Test DEMO-04 đăng nhập đúng tám persona từ bảng, S0 qua ADMIN API thật, kiểm tra
book/replay/quota/owner/propose/accept/decline/cancel/inbox, hai ADMIN xung đột,
reset core ngoại tuyến với routing thủ công được giữ và cookie cũ bị thu hồi.
Đó là FastAPI/ASGI + MySQL thật, **không phải browser/deployment/teammate evidence**.
Các bài worker/outcome dùng fixture/clock kiểm soát, kiểm tra persisted side effect;
không sửa giờ của target demo đang hoạt động.

Ghi command, exit code, số pass/fail/skip, Python/OS và HEAD đầy đủ. Các suite có thể
chồng nhau; không cộng count thành “tổng test duy nhất”. Link artifact/checks đúng
PR/SHA. Kết quả chạy tự động của tác giả nằm riêng, không điền thay cột Actual ở I2.

## I4 — Kết luận và corrections

- [ ] Người độc lập đã thực hiện trên target fresh được phép, điền I1/I2 bằng kết quả thật.
- [ ] Corrections có step, hiện tượng, expected/actual, cách sửa và kết quả chạy lại.
- [ ] Không còn lỗi blocker; các bước dài hạn ghi đúng loại bằng chứng và prerequisite.
- [ ] Người review xác nhận không có bí mật/dữ liệu thật và không gộp proof lab với SLO/drill.
- [ ] Link PR/CI cuối cùng đã đối chiếu; đủ điều kiện review/merge theo issue #126.

Hiện các ô để trống có chủ ý. Chỉ người thực hiện thực tế mới cập nhật biên bản;
không có một lần chạy độc lập hay chấp thuận merge được ngầm suy ra ở tài liệu này.
