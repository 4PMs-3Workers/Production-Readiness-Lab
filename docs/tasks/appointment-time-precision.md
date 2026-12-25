# Độ chính xác giờ lịch hẹn — Issue #116

## Quy tắc hiển thị

`formatBusinessTime(instant, timezone?)` giữ nguyên chữ ký. Giây khác 0 hiển thị
`HH:mm:ss`; giây bằng 0 hiển thị `HH:mm`, kể cả timestamp có phần thập phân.
Ví dụ `01:00:30Z` hiển thị `08:00:30` tại `Asia/Ho_Chi_Minh` và `01:00:30`
tại UTC. Locale vẫn là `vi-VN`; múi giờ lấy từ context hiện có. Ngày được đổi
theo cùng múi giờ, kể cả khi đi qua nửa đêm.

`formatBusinessDateTime` dùng cùng quy tắc giây, giữ kiểu ngày `medium` và thứ tự
giờ/ngày tiếng Việt của inbox. Timestamp tạo thông báo và timestamp lịch hẹn đều
đi qua helper này. Hook múi giờ của BIZ-01/Issue #113 giữ quyền sở hữu context,
fallback UTC có nhãn, retry và việc đổi tài khoản; phần sửa này không tạo luồng
khôi phục context thứ hai.

Các nhãn slot, xác nhận, kết quả, danh sách/chi tiết sinh viên và nhân viên,
lịch sử/so sánh đề xuất sử dụng formatter chung. Ô giờ đề xuất có `step=1`;
converter chấp nhận `HH:mm` hoặc `HH:mm:ss`, kiểm tra giây `00..59` và giữ cách
từ chối DST gap/fold hiện có. Khi chỉ đổi địa điểm, timestamp gốc được giữ nguyên
từng ký tự, bao gồm microsecond. Phần giây thập phân không hiển thị trong UI;
không làm tròn/cắt timestamp trong request hoặc thay đổi hợp đồng backend/schema.

## Thiết kế và chia commit

Base được fetch ngày 08/12/2026: `e788e318ed0f1b8bcbb1406c38592e014667bf27`
(`origin/develop`). Branch: `feature/issue-116-time-precision`.
Worktree riêng: `D:/Codex/CodexHome/worktrees/issue-116/Production-Readiness-Lab`.
Kế hoạch chi tiết được lưu cục bộ tại
`docs/superpowers/plans/2026-12-08-issue-116-time-precision.md` (thư mục được
repository chủ động ignore).

1. Formatter dùng chung, proposal input/converter và unit tests trực tiếp.
2. Inbox dùng chung quy tắc, kiểm thử ngày/múi giờ và recovery hiện có.
3. Component/API E2E trên các luồng liên quan, ảnh và bằng chứng xác minh.

CodeGraph repo chính đã được truy vấn trước khi định vị code. Graph ở checkout
cũ nên source hiện tại trong worktree là nguồn quyết định, đặc biệt với inbox.
Superpowers được đọc từ plugin cache cục bộ và áp dụng theo quy trình tương đương;
runtime không cung cấp công cụ `Skill`. AI review độc lập phát hiện test cũ sửa
giờ Thứ Hai nhưng chọn ngày mai; đã sửa để UI và availability API cùng chọn rõ
Thứ Hai. Lượt review bổ sung không còn finding Critical/Important. Đây là AI
review source, chưa thay cho human review hoặc CI.

## Bằng chứng mới ngày 08/12/2026

Node `24.19.0`, npm `12.2.0`, Python `3.11` trong `.venv` riêng. API smoke dùng
MySQL `8.4.11` container test riêng và schema Alembic do harness tạo/xóa;
revision `20261127_1200_quota_acct_merge`. MySQL image:
`mysql@sha256:0f51e63e537a1f176423fa03ef559aabe6fa4372a53160a44bc7e75da7d15364`.
Các ảnh chỉ chứa tài khoản và nội dung fixture giả. Log thô và credentials nằm
ngoài file được track.

| Kiểm tra             | Lệnh/phạm vi                                                                                                                | Kết quả mới                                                           |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| TDD unit RED         | `vitest run` cho business/proposal/staff time trước khi sửa                                                                 | 9 failed, 29 passed, đúng nguyên nhân mất giây/converter từ chối giây |
| TDD inbox RED        | `notification-inbox.test.tsx` trước khi sửa inbox                                                                           | 16 failed, 14 passed, gồm ca timezone/retry với timestamp chứa giây   |
| Frontend             | `vitest run --maxWorkers=1 --config src/frontend/vitest.config.ts`                                                          | 585 passed / 46 files                                                 |
| Frontend quality     | Workspace `format:check`, `lint`, `typecheck`, `build`                                                                      | Đạt; production build ở chế độ API                                    |
| API E2E mới          | `appointment-time-precision.spec.ts`, desktop/mobile × UTC/Vietnam                                                          | 4 passed; API và MySQL thật, không mock business routes               |
| API E2E bị ảnh hưởng | Admin shared draft + inbox UTC context-only 503/retry, desktop/mobile                                                       | 6 passed                                                              |
| Rollout unit family  | Toàn bộ `tests/backend/unit/test_rollout*.py`                                                                               | 197 passed                                                            |
| MySQL integration    | Availability endpoints, booking context, admin booking configuration, proposal boundaries, notifications; `--require-mysql` | 95 passed, không skip                                                 |
| Python quality       | Black/Ruff trên phạm vi backend và rollout theo CI; Pyright                                                                 | Đạt; Pyright 0 errors/warnings                                        |
| Dependency audit     | Root npm lock + `requirements.txt`, `requirements-offhost.txt`, `requirements-dev.txt`                                      | Approved, 0 findings, 0 exceptions                                    |

API E2E xác minh nhãn radio, xác nhận/kết quả/chi tiết, list/detail staff,
đề xuất chỉ đổi địa điểm, lịch sử proposal và inbox của hai vai trò. POST booking
phải bằng chính chuỗi `starts_at` từ availability; POST proposal phải bằng chính
chuỗi timestamp đã lưu. Sau tạo proposal, GET kiểm tra thời gian gốc vẫn giữ
nguyên và trạng thái đã lưu là `CHANGE_PENDING`. Browser timezone cố định
`America/Los_Angeles` để kiểm chứng không dùng nhầm múi giờ máy người dùng.

Lượt API E2E đầu thất bại vì locator xác nhận khớp cả main và sidebar summary,
không phải lỗi timestamp; đã scope vào region `Kiểm tra và xác nhận` và chạy lại
đủ bốn ca đạt. Giữ nguyên timeout và assertions nghiệp vụ. Một lượt component
chạy đồng thời bị chậm lúc tải proposal; chạy đầy đủ tuần tự đạt, không tăng
timeout hoặc bỏ test. Helper E2E inbox cũ còn chọn nhãn không có giây cho fixture `:30`; đã truyền nhãn chính xác theo fixture và chạy lại sáu ca đạt.

[Bản tổng hợp xác minh](../evidence/issue-116/verification-2026-12-08.json) và
[summary E2E đã lọc](../evidence/issue-116/affected-api-summary.json) lưu kết quả mới;
raw logs được giữ trong `build/issue-116/` cục bộ (ignored).

Git blob của implementation đã kiểm chứng:

| File                                                         | Git blob                                   |
| ------------------------------------------------------------ | ------------------------------------------ |
| `src/frontend/lib/business-time.ts`                          | `906cf6aaa9d3371a059ebb07a8eb592de8c2b76e` |
| `src/frontend/lib/staff-time.ts`                             | `03a3b43513fa24a8b8c8fc80928b6ccfea089d71` |
| `src/frontend/features/proposals/proposal-form.tsx`          | `57e0970177d961f60a5a7fe6ce23bd30c5c55dd3` |
| `src/frontend/features/notifications/notification-inbox.tsx` | `c3d691bb8fc67b91512928d0c75f58c835a8d33e` |
| `package-lock.json` (không đổi)                              | `04ee4a03a83f9524d6e820749359e7b90008e23a` |

## Ảnh smoke và cách kiểm tra

| Luồng            | Desktop                                                            | Mobile                                                            |
| ---------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------- |
| Kết quả đặt lịch | [Ảnh](../evidence/issue-116/api-desktop-booking-result.png)        | [Ảnh](../evidence/issue-116/api-mobile-booking-result.png)        |
| Inbox            | [Ảnh](../evidence/issue-116/api-desktop-notification-inbox.png)    | [Ảnh](../evidence/issue-116/api-mobile-notification-inbox.png)    |
| Xác nhận đề xuất | [Ảnh](../evidence/issue-116/api-desktop-proposal-confirmation.png) | [Ảnh](../evidence/issue-116/api-mobile-proposal-confirmation.png) |

1. Trong môi trường demo tách biệt, admin cấu hình tuần mở `08:00:30`, đóng
   `17:00:30`; giữ nguyên quota và các cấu hình nghiệp vụ còn lại.
2. Sinh viên chọn nhu cầu/cố vấn/ngày. Nhãn slot và xác nhận phải hiện
   `08:00:30 – 08:30:30`. Đối chiếu request booking với response availability.
3. Kiểm tra kết quả, chi tiết, inbox; đăng nhập staff, xem list/detail rồi chỉ
   đổi địa điểm. Ô giờ và cả hai bên so sánh phải giữ `:30`.
4. Đổi cấu hình sang UTC rồi lặp lại. Timestamp lưu không bị thay đổi chỉ để
   khớp nhãn. Với slot giây `00`, nhãn vẫn gọn `HH:mm`.
5. Tự chạy tự động sau `npm ci`, thiết lập `MYSQL_TEST_URL` cho MySQL test cho
   phép tạo schema và `FRONTEND_E2E_PYTHON` tới Python môi trường riêng:
   `npm --workspace src/frontend run build`, rồi
   `npm --workspace src/frontend run test:e2e:api -- appointment-time-precision.spec.ts`.
   Build cần `NEXT_PUBLIC_APP_MODE=api` và `API_UPSTREAM_URL=http://127.0.0.1:8101`.
   Biến tùy chọn `TIME_PRECISION_SCREENSHOTS` bật lưu ảnh fixture.

Các số đo trên thuộc harness cục bộ; không phải bằng chứng hiệu năng/availability
của deployment. Không merge hoặc deploy trong công việc này. Trạng thái workflow
phải xem trên SHA cuối của PR; kết quả local và lịch sử không thay thế CI mới.

## Bổ sung sửa CI PR #137 ngày 08/12/2026

Đã tải log thật của [Backend models — pull request](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48076973847/job/147514433235)
trên head `1e30314c789f7085f1165f12b152d9e7dd975ad8`. Lệnh thất bại:
`python -m pytest tests/backend tests/load -m "not load" -q --require-mysql --junitxml=build/backend-tests.xml`.
Kết quả: 1 failed, 2837 passed, 7 deselected. Ca lỗi là
`test_system_expiry_does_not_need_active_participants_or_an_interactive_session`:
nhận `Outcome.FAILED` thay vì `Outcome.EXPIRED`. Cả 7 workflow push và 7 workflow
pull request còn lại trên head đó đều thành công. Assertion cũ chỉ in outcome;
log CI không quan sát được reason, nên chưa xác nhận nguyên nhân trực tiếp của
lượt CI đó là timeout.

Regression cục bộ thêm hai ca SQL trễ 0 và 1,25 giây bằng `SELECT SLEEP(:delay)`
trong giao dịch MySQL thật, sau khi tạo fixture và vô hiệu hóa hai tài khoản.
Trước sửa: 1 passed, 1 failed; ca 1,25 giây trả
`FAILED / DEADLINE_EXCEEDED` sau khoảng 1,015 giây. Sau sửa: 2 passed.
Đây là bằng chứng tái hiện cơ chế lỗi cục bộ, không phải log reason của CI gốc.

Fixture `worker_env` dùng lại `policy_settings` hiện có cho kiểm thử correctness:
query 10 giây, lock 5 giây, request 20 giây; giữ schema pin riêng. Các giới hạn
production, fixture toàn cục và workflow không đổi. Các ca deadline tự chọn đủ
ba giới hạn và đặt 0,1 giây cho giới hạn đang kiểm tra; ca cancellation giữ ba
ngân sách tường minh. Regression
xác minh dữ liệu đã lưu: proposal `EXPIRED`, appointment `CANCELLED`, actor hệ
thống, đúng 1 audit/2 thông báo; xử lý lại cùng ID trả `NOOP` và không nhân đôi
side effects. Assertion mới kèm toàn bộ `CandidateResult` để lần lỗi sau hiện
reason và thời lượng.

Hai lượt backend tổng quát local chưa hoàn tất và đã được ngắt; không tính là
kết quả đạt. Lượt đầu dùng storage Docker thông thường, lượt sau dùng MySQL
`8.4.11` riêng với `/var/lib/mysql` trên tmpfs để giảm I/O. Kiểm tra cuối chạy
trọn `tests/backend/unit`, `tests/load` (trừ marker `load` theo CI) và toàn bộ
`tests/backend/integration/worker` với `--require-mysql`, gồm đầy đủ rollout
unit family và 71 test MySQL worker bị ảnh hưởng. Trong các lượt kiểm chứng sau
khi sửa fixture, giữ nguyên assertions và ngân sách đã chọn; cấu hình production
không đổi. Log của mọi lượt nằm trong `tmp/pr137-ci/` (ignored).
Node `24.17.0`, npm `12.2.0`, Python `3.12.2` trong môi trường `.venv` cô lập;
khác runner CI Ubuntu/Python 3.11 nên kết quả local không thay thế kết quả CI mới.

Kết quả phạm vi cuối trên Windows: **1921 passed, 3 failed, 1 skipped**; trong đó
**71/71 MySQL worker** và **197/197 rollout unit** đều đạt, không skip. Frontend
**585/585 tests, 46 files**; format, lint, typecheck, Black, Ruff, Pyright đều đạt.
Audit root npm lock và đủ ba root Python: approved, 0 findings, 0 exceptions.

Ba lỗi ngoài phần sửa được giữ nguyên và ghi đủ trong JSON: hai ca
`test_compose_env_roundtrip_under_non_utf8_default[NFC/NFD]` thất bại trước writer
vì Windows vẫn dùng `cp65001` (UTF-8); ca
`test_process_exits_while_the_otlp_http_export_is_blocked` hết cutoff 2 giây trong
bước import (đo riêng import khoảng 2,18 giây), chưa tạo runtime/close. Một skip
có sẵn là `test_operator_attestation_tree_is_traversable_under_restrictive_umask`
vì Windows không có POSIX umask. Không thêm skip hoặc nới bất kỳ assertion nào.

Kiểm tra bổ sung dùng Python Linux `3.12.13`, pytest `9.0.3` và thư viện test
Python thuần đã pin sẵn: hai ca Compose đạt trên Linux; OTLP còn lỗi khi đọc qua
bind mount Windows, sau đó đạt **1 passed / 1,23 giây** khi dùng storage trong
container. Test và runtime copy giữ nguyên từng byte, vẫn cutoff 2 giây và
assertion close dưới 0,2 giây. Không gọi lượt Windows tổng thể là xanh. Một lượt
cài dependency cho harness Linux bị dừng do tải chậm; không tính là test đạt.
AI review độc lập của bản sửa không có finding cần sửa; đây không phải human
review. [Bằng chứng bổ sung](../evidence/issue-116/ci-followup-2026-12-08.json)
lưu kết quả mới và hash log cục bộ. Giữ nguyên toàn bộ bằng chứng/ảnh trước đó.
Theo yêu cầu của người dùng, sau push dừng ngay và không chờ CI chạy; trạng thái
CI của commit mới chưa được xác minh.
