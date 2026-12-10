# Issue #119 — xác nhận đăng xuất chủ động (UX-05)

Ngày kiểm chứng: 2026-12-09 (Asia/Saigon). Base đã fetch:
`bcde630` trên `origin/develop`. Branch:
`feature/issue-119-logout-confirmation`. Không merge hoặc deploy.
Implementation commits: `63c7e0d` và `2e951e4`.

## Thiết kế và phạm vi

Dialog native có tên “Bạn có chắc muốn đăng xuất?”, mặc định focus “Ở lại”,
giữ Tab/Shift+Tab và trả focus khi hủy/Escape. Dialog portal ra body để không bị
CSS header hoặc vùng riêng bị tháo che mất. API provider giữ trạng thái dialog
qua logout pending; mock giữ trạng thái ngay tại account vì reset đồng bộ.

Mở/hủy không gửi logout/CSRF và không xóa session, draft, lịch hoặc đổi route.
Chỉ xác nhận mới chạy luồng CSRF/session revocation hiện có. Guard đồng bộ chặn
gửi trùng. ID/vai trò/session generation được chụp lúc mở và kiểm tra bằng cơ chế
write guard sẵn có trước POST; xác nhận bị khóa trong lúc kiểm tra lại phiên.
Phiên thay đổi được báo rõ và yêu cầu kiểm tra lại, không thu hồi nhầm phiên mới.
Chỉ HTTP 204 xác nhận thành công; mất phản hồi, timeout/server hoặc 2xx ngoài
hợp đồng hiển thị kết quả chưa xác định. Không tự gửi lại logout.

Tất cả điểm logout API (header, trang login đã đăng nhập, ba wrong-role gate)
dùng cùng trigger. Hết hạn/thu hồi tự động không chờ dialog. Sau lỗi, vùng riêng
vẫn bị xóa theo hợp đồng cũ; đóng thông báo để dùng “Kiểm tra lại phiên”.
Mock reset lỗi dùng thông báo demo riêng, không mô tả một phiên máy chủ giả.

Mock hiện chỉ có STUDENT. STAFF/ADMIN mock tiếp tục hiện cổng chưa bật; tạo
xác thực mock mới nằm ngoài Issue. Ba vai trò đều được kiểm tra ở API thật.
UX-07 (#120) vẫn mở: giữ nguyên shell/account CSS và vị trí header, thêm CSS
dialog riêng, không thực hiện notification bell trong Issue này.

Không thay API backend, schema, cookie, quyền, quota hoặc chính sách CSRF.
Client chỉ dùng chặt hơn hợp đồng logout hiện hữu.

## Kế hoạch commit và review

1. `feat(auth): confirm intentional API logout across roles` — shared dialog,
   provider và mọi API trigger cùng component regression.
2. Mock và browser integration, kèm sửa các phát hiện review về identity,
   focus sau revalidation và HTTP 204; tests đi cùng hành vi.
3. Bằng chứng kiểm chứng, ảnh và hướng dẫn bàn giao.

Đã áp dụng Superpowers từ cache: worktrees, brainstorming, writing-plans,
executing-plans/TDD, systematic-debugging, verification-before-completion và
requesting-code-review. Thiết kế/kế hoạch chi tiết được lưu trong thư mục
`docs/superpowers/` bị ignore theo convention; không chờ duyệt theo ủy quyền.
Đã dùng CodeGraph repo chính trước khi đọc code; account/provider khớp base,
shell đã thay đổi nên source worktree hiện tại là căn cứ. Không tạo index.

AI review độc lập (đọc diff, không phải human approval) phát hiện và dẫn đến
regression RED/GREEN cho thay phiên trong lúc dialog mở, pending verification,
focus trigger login được dựng lại và phản hồi 202. Ca expire được truyền đúng
tài khoản; assertion Back của mock chờ route và trạng thái thực sự sau navigation.

## Component/unit và frontend quality

- Baseline session/gate: 53/53.
- RED API: 17/17 thất bại vì chưa có dialog; GREEN API + session/gate: 70/70.
- RED mock: 4/4; GREEN mock + history: 8/8.
- Review regressions: RED identity (4), RED bổ sung (6); GREEN cuối cùng
  cùng API session: 67/67.
- Full frontend bản ổn định: **642/642, 50 files**, không skip;
  `npm --workspace src/frontend run test -- --maxWorkers=1`.
- `format:check`, `lint`, `typecheck`: PASS.
- Node thực tế **24.19.0**, npm **12.2.0**; Node ZIP được đối chiếu checksum
  chính thức; `npm ci` từ lock hiện có, không đổi dependency.

Log full suite ban đầu vẫn giữ: default worker có 12 lỗi timing; hai worker
có 4 lỗi và timeout khởi động worker. Không tăng timeout, sửa assertion hoặc
skip để vượt qua. Một lượt serial giữa chừng bị vô hiệu bởi việc đang bổ sung
regression mock-copy; lượt ổn định cuối chạy toàn bộ và xanh như trên.

## Browser/API/MySQL

Harness dùng schema MySQL riêng, MySQL 8.4.11 và FastAPI thật với dữ liệu
giả lập, không thay business routes. API build production PASS.
Lượt E2E đầu: 20 passed, 16 failed; 12 ca Back chưa tạo history riêng cho
STAFF/ADMIN và 4 ca chọn trùng alert với route announcer của Next.js. Đã lưu
nguyên log/context, sửa fixture history và chọn đúng alert có nút recovery;
không giảm kiểm tra revoke, replay cookie, focus hay business state.
Lượt mới: **72/72 PASS** (36 ca logout mới và 36 lượt luồng cũ bị ảnh hưởng),
desktop/mobile, không retry/skip, `globalErrors=0`, `complete=true`; 13.1 phút.
Trong đó có kiểm tra bản ghi session đã revoked và replay cookie cũ trả 401,
Back vào một trang riêng thật, giữ phiên mới khi lời xác nhận cũ bị từ chối,
rồi thực hiện một lần logout mới hợp lệ. Ảnh chụp đủ ba vai trò tại
320/390/1280px đã được xem trực tiếp.

Xem [summary đã allowlist](../evidence/issue-119/2026-12-09/api-e2e-summary.json)
và [manifest ảnh/source](../evidence/issue-119/2026-12-09/manifest.json).
Mock production build: PASS. Full mock E2E: **76/76 PASS**, desktop/mobile,
không retry/skip (`--retries=0`), `globalErrors=0`. Đã xem ba ảnh mock tại
320/390/1280px. Xem [mock summary](../evidence/issue-119/2026-12-09/mock-e2e-summary.json)
và [mock manifest](../evidence/issue-119/2026-12-09/mock-manifest.json).

API E2E chạy 18 tên ca cũ có caller logout bị ảnh hưởng, cộng hai file regression
mới, trên hai projects. Các ca API không bị ảnh hưởng và Compose toàn stack
được giao cho workflow hiện có trên head PR; không ghi chúng là đã chạy local.

## Backend quality và rollout

- Black: PASS, 529 files không đổi. Ruff: PASS. Pyright 1.1.407:
  0 errors, 0 warnings, 0 informations.
- Lượt mở rộng `tests/backend/unit tests/rollout -k rollout`: 199 passed,
  2 refused vì thiếu `RUN_ROLLOUT_REHEARSAL=1`. Hai ca này là Linux Compose
  rehearsal, không phải unit; không báo là đã chạy rehearsal.
- Full rollout unit family đúng phạm vi:
  `pytest tests/backend/unit -k rollout -q`: **197 passed**.
- Đã collect và chạy **42/42 auth integration**, không skip:
  `test_auth_endpoints.py`, `test_auth_failures.py`, `test_auth_concurrency.py`
  với `--require-mysql`; 158.47 giây. Đây là kiểm chứng lab, không phải số đo
  hiệu năng production.

## Dependency audit

`npm audit --package-lock-only --json`: 0 vulnerabilities.
Pip-audit 2.10.1 trong môi trường tool riêng, đọc đủ `requirements.txt`,
`requirements-offhost.txt`, `requirements-dev.txt`: 0 known vulnerabilities.
`check_dependency_advisories.py`: approved, 0 findings, không dùng ngoại lệ.
Inventory Git chỉ có một npm lock root `package-lock.json` cho workspace;
`images.lock.json` là image digest inventory, không phải npm lock khác.

## Tự kiểm tra

1. API: đăng nhập STUDENT, STAFF rồi ADMIN; bấm Đăng xuất. Kiểm tra focus “Ở lại”,
   Tab/Shift+Tab, Escape và route vẫn giữ nguyên. Xác nhận rồi thử Back hoặc mở
   lại URL riêng: phải quay về login. Chỉ một POST logout khi đang pending.
2. Chặn/mất phản hồi logout: UI phải báo chưa xác định, không báo đã thu hồi;
   đóng thông báo và kiểm tra lại phiên trước thao tác tiếp theo.
3. Mở dialog rồi thu hồi phiên ở tab khác: phiên cũ tự được dọn. Đổi tài khoản
   hoặc generation trước confirm không được thu hồi phiên mới.
4. Explicit mock: mở/hủy giữ lịch và phiên; confirm xóa demo, về login, Back
   không khôi phục danh tính/lịch. STAFF/ADMIN mock vẫn không hỗ trợ.
5. Kiểm tra viewport 320, 390 và desktop; ảnh bằng dữ liệu fictional được lưu
   cùng evidence sau khi xem trực tiếp.

Raw logs, cookie, credentials và payload CI riêng tư ở ngoài tracked files.
Các ảnh/summary được đưa vào repo chỉ dùng fixture và dữ liệu đã kiểm tra.

## Tiêu chí nghiệm thu và giới hạn

| Tiêu chí | Bằng chứng mới |
| --- | --- |
| Mở/hủy không logout hoặc xóa session/route | Component ba vai trò + mock, spy trước open; API/me vẫn 200 |
| Escape, focus trả trigger, Tab/Shift+Tab | Component + Chromium ở ba kích thước; revalidation login và cancel trong lúc kiểm tra |
| Chỉ confirm gửi operation một lần khi pending | Held-response component; một CSRF/POST, dialog còn sau private unmount |
| Thành công chặn Back và cookie cũ | API ba vai trò: revoked row, replay cookie 401, protected history/reopen bị chặn; mock Back chờ state thực |
| Lỗi không báo thành công, có recovery thật | 403/network/503/202/lost committed response; check session và logout sau đó |
| Expiry/revocation không chờ xác nhận | Component ba vai trò + MySQL/Chromium revoke đúng từng tài khoản |
| Mock tương ứng và phối hợp UX-07 | Mock STUDENT đầy đủ; STAFF/ADMIN chưa có auth mock, cổng vẫn báo rõ; không đổi shell/account CSS |

Các kiểm tra lab ở trên không chứng nhận môi trường production. AI review không
phải phê duyệt của người trong nhóm. Hai Linux Compose rollout rehearsal đã nêu
chưa chạy local; CI của head sẽ được kiểm tra và ghi riêng trong PR. Chưa merge,
deploy, hoặc thay đổi dữ liệu thật. Worktree chính và các worktree khác được giữ.

## Bổ sung ngày 2026-12-10 — focus sau lỗi đăng xuất

[Review trên PR #147](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/147#issuecomment-7573752414)
ghi nhận rằng Enter trên nút Đóng sau HTTP 503 đưa focus về body ở trang login
đã đăng nhập. Vitest tái hiện lỗi tại assertion focus của nút kiểm tra phiên.

Khi người dùng đóng dialog lỗi API, dialog trả focus về nút Kiểm tra lại phiên
của giao diện phục hồi sau khi lớp modal đóng. Hủy trước khi xác nhận và đóng
thông báo lỗi mock vẫn trả focus theo luồng cũ.

Playwright với FastAPI/MySQL lab đạt 4/4 trên desktop/mobile. Ca 503 được mô
phỏng ở đúng POST logout, giữ nguyên HTTP status và mã lỗi để chạy luồng xử lý
lỗi thật của frontend. Hai lần Enter lần lượt đóng dialog và kiểm tra phiên.
Test xác nhận chỉ một POST trước phục hồi, sau đó một xác nhận mới thu hồi
phiên thật. Ca mất phản hồi sau khi backend commit cũng qua trên cả hai project.

Bằng chứng và ảnh ngày 2026-12-09 vẫn mô tả bản đã kiểm tra ngày đó.

Lượt kiểm chứng mới dùng Node 24.19.0 và npm 12.2.0. Vitest tuần tự đạt
643/643, không tăng timeout. API production build, format, lint, typecheck,
Black, Ruff và Pyright đều đạt. Rollout unit đạt 197/197. Audit npm và ba
requirements root Python đều không báo lỗ hổng.
