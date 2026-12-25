# Kiểm chứng Issue #118 — UX-03, 08/12/2026

## Danh tính và phạm vi

- Base đã fetch: `e788e318ed0f1b8bcbb1406c38592e014667bf27` (`origin/develop`).
- Branch: `feature/issue-118-readability`; worktree riêng dưới `D:/Codex/CodexHome/worktrees/issue-118`.
- Node 24.19.0; npm 12.2.0; Python 3.11.4 trong `.venv` riêng; MySQL 8.4.11,
  container riêng tại loopback 33118; Playwright 1.64.0; Windows Chromium 156.0.8078.4.
- Schema harness: `20261127_1200_quota_acct_merge`; không đổi schema/API/nghiệp vụ.
- Token `--muted` và font stack Arial/Helvetica/sans-serif hiện có được giữ nguyên.
  Không sửa `globals.css`; giữ menu compact, status filter và xử lý lỗi múi giờ đã merge.
- UX-02 #117 và BIZ-01 #113 đã đóng tại lúc khảo sát. UI-01 #116 không thay đổi ba
  file CSS trong nhánh được đối chiếu. Không gửi thông báo hoặc tuyên bố chủ sở hữu đã review.
- Giữ nguyên `.gitignore` local ở repo chính, các worktree khác và bằng chứng lịch sử.
  Báo cáo local cũ trong Issue là tham chiếu; không tính kết quả 25 test cũ thành CI mới.

## A — Card chi tiết nhân viên

- Tích hợp đúng một class `resultCard` → `historyCard`; dùng padding và grid sẵn có.
- RED quan sát trên build base: 1536px có card 720px, parent 1232px; inset 1px.
  Assertion `toBeCloseTo(parent)` thất bại (720 so với 1232).
- Regression trình duyệt kiểm tra rộng bằng parent, inset 25px desktop/21px mobile,
  hai/một cột và không tràn ngang ở 1536/1024/390/320px. Breakpoint thực tế là 600px.
- Lượt GREEN đầu: 2/2 project desktop/mobile pass, không retry; staff/proposal component
  tests: 39 passed. Bộ regression và ảnh mới được kiểm chứng lại sau sửa typography.

| CSS viewport            | Card / parent (px) | Inset (px) | Cột | Tràn ngang |
| ----------------------- | ------------------ | ---------- | --- | ---------- |
| 1536                    | 1232 / 1232        | 25         | 2   | 0          |
| 1024                    | 776 / 776          | 25         | 2   | 0          |
| 390                     | 358 / 358          | 21         | 1   | 0          |
| 320                     | 288 / 288          | 21         | 1   | 0          |
| 768 (browser zoom 200%) | 520 / 520          | 25         | 2   | 0          |

## B — Chữ phụ và tương phản

- Chữ phụ 9–12px trong portal/booking được tăng lên ít nhất 13px, kể cả media query.
  Chữ muted dùng lại `var(--muted)` (`#526578`); trạng thái xanh/nâu dùng sắc đậm hơn.
- Kiểm tra foreground với nền composited thực tế; không giả định mọi nền là trắng.
  Chạy qua các bước booking, selected purpose/staff/date/slot, menu active/hover,
  notification chưa đọc/đã đọc. Control disabled và nhãn chỉ dành cho screen reader
  không thuộc phép đo chữ thường đang hiển thị.
- Test-first: bộ booking readability RED trên CSS cũ, gồm header caption 12px,
  contrast 3.67:1; notification eyebrow RED do weight vẫn là 800.
- Đây là phép kiểm tra readability có phạm vi, không phải chứng nhận WCAG toàn ứng dụng.
- 15 trường hợp capture sau sửa: chữ hiển thị nhỏ nhất 13px, contrast thấp nhất
  **5.496:1**, không có hàng chữ hiển thị bị clipping, không tràn ngang.
  Xem `measurement-summary.json`; selected/read/unread còn được kiểm tra trong E2E.

## C — Font tiếng Việt

- Trước sửa, CDP `CSS.getPlatformFontsForNode` quan sát Arial Black 13 glyph và Times
  New Roman Bold 2 glyph cho `HỘP THƯ CÁ NHÂN`, đúng vấn đề nêu trong Issue.
- Sửa source tập trung: weight 800 → 700; cỡ chữ 11 → 13px; line-height kế thừa 1.6.
- Sau sửa phải có một font cho 15 glyph; tên font Arial-BoldMT chỉ assert trên Windows.
  Linux CI kiểm tra một font/15 glyph, không được tính là bằng chứng Windows.
- CDP sau sửa quan sát **Arial-BoldMT, 15 glyph** tại bốn kích thước và zoom 200%;
  eyebrow cao/line-height 20.8px. Đã mở ảnh desktop, mobile và zoom để review bằng mắt.
- Chưa kiểm chứng macOS, Linux giao diện thực, Firefox, Safari hoặc thiết bị vật lý.

## Kiểm tra đã chạy

| Kiểm tra                       | Phạm vi/lệnh                                                                                                      | Kết quả local                                                     |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Frontend unit/component        | `node node_modules/vitest/vitest.mjs run --config src/frontend/vitest.config.ts --maxWorkers=2`                   | 45 files, 562 passed                                              |
| Frontend format/lint/typecheck | workspace `format:check`, `lint`, `typecheck`                                                                     | Passed; chạy lại checks bị ảnh hưởng sau sửa harness              |
| Build                          | `NEXT_PUBLIC_APP_MODE=api`, workspace production build                                                            | Passed; upstream ban đầu 8101, lượt cô lập 8118                   |
| Python quality                 | Black theo các root CI và deploy; Ruff trên toàn src/backend/tests/backend/tests/load/tools; Pyright toàn project | Black 498 files unchanged; Ruff passed; Pyright 0 errors/warnings |
| Rollout                        | Toàn bộ 29 file `tests/backend/unit/test_rollout*.py` (PowerShell expand thành argv)                              | 197 passed                                                        |
| MySQL collect                  | staff appointment API/management, notifications, change proposals, `--collect-only --require-mysql`               | 68 collected                                                      |
| MySQL integration              | Cùng bốn file, `-q --require-mysql`                                                                               | 68 passed, không skip                                             |
| Audit                          | npm lock + cả `requirements.txt`, `requirements-offhost.txt`, `requirements-dev.txt`; pip-audit 2.10.1            | Approved, 0 findings, 0 exceptions                                |

## E2E cuối

- E2E layout/readability/staff/menu: **40 passed**, desktop + mobile, 0 retries/global errors;
  `2026-12-08-api-layout-readability-summary.json`.
- E2E proposal/notification sau sửa origin: **28 passed**, desktop + mobile, 0 retries/global errors;
  `2026-12-08-api-proposal-notification-summary.json`. Tổng 68 ca E2E API liên quan pass.
- E2E demo toàn bộ: **68 passed** với hai worker, desktop/mobile, không đổi timeout;
  `2026-12-08-mock-e2e-summary.json`. API build được khôi phục sau lượt demo.

## Các lượt thất bại và điều chỉnh harness

- Một lượt Black mở rộng thêm toàn bộ `tools` phát hiện `tools/infra/generate_gateway_routes.py`
  cần format. Kiểm tra chính Git blob base qua stdin cũng thất bại; file không có diff.
  File này ngoài root Black của CI hiện tại, được giữ nguyên. Không thêm ignore/exception.
- Lượt đầu truyền wildcard nguyên văn cho pytest trên Windows không collect test nào;
  chạy lại với danh sách đường dẫn thực tế cho 197 test pass, không đổi test.
- Cổng E2E 3101/8101 của một công việc khác đang dùng: Playwright từ chối server,
  0 attempts. Không dùng `reuseExistingServer` hoặc dừng server đó.
- Launcher và config ngoài repository đổi origin/cổng sang 3118/8118; dùng nguyên
  harness MySQL/app và validate lại Settings với origin mới. Không sửa kiểm tra bảo mật.
- Hai suite cũ hard-code origin 3101 cho context phụ/request; lượt cô lập bị dừng khi
  phát hiện nguy cơ truy cập fixture khác. Sửa tests lấy origin của trang đang chạy;
  giữ nguyên expected status, CSRF, quyền, persisted state và side-effect assertions.
- Có lượt thử private config `.ts` ngoài package không load được ESM; đổi đuôi `.mts`.
  Một filter diagnostic không chọn test nào; không tính hai lượt đó thành test pass.
- Raw logs, fixture chứa session và credentials nằm ngoài tracked evidence.
- Probe capture đầu tính nhãn `srOnly` 1×1px là chữ đang hiển thị và báo clipping.
  `2026-12-08-initial-capture.json` giữ nguyên chẩn đoán. Script nhận diện nhãn ẩn qua
  kích thước, absolute positioning, overflow và clip; giữ nguyên ngưỡng cho chữ hiển thị.
- Chụp `fullPage` khi browser zoom 200% tạo PNG 768px bị cắt nửa chiều ngang, dù layout
  không tràn. Sáu ảnh chẩn đoán được giữ dưới `diagnostics/`; **không dùng để nghiệm thu**.
  Ảnh zoom cuối chụp viewport 1536×1000px, xác minh kích thước PNG và CSS viewport 768.

## Ảnh và cách tái kiểm chứng

- `before-*`: build production của base, origin cô lập 3118, trước sửa card và typography.
  Byte `git show` của bốn file được dùng để rebuild; Git kiểm tra toàn `src/frontend`,
  package và lock giống base trước build, rồi khôi phục nguyên byte source hiện tại
  trong `finally`. Xem `baseline-build.json`; baseline ban đầu ở 3101 giữ trong diagnostics.
- `after-*`: build đã sửa, origin local cô lập 3118; cùng dữ liệu hư cấu/harness.
- Mỗi phase có staff detail, staff inbox, booking tại 1536/1024/390/320 và zoom 200%.
- Zoom dùng Chromium extension `chrome.tabs.setZoom(2)`; xác minh zoom thực là 2,
  CSS viewport từ 1536 còn 768. Không mô tả CSS zoom hoặc mobile emulation là thiết bị thật.
- Chỉ ảnh zoom dùng viewport screenshot; các ảnh không zoom dùng full-page screenshot.
  Đợi proposal panel và múi giờ inbox tải xong trước capture để hai phase ổn định.
- `before-browser.json`/`after-browser.json`: geometry, font CDP, foreground/background,
  cỡ chữ và clipping. `screenshots.sha256`: checksum ảnh. `source-identities.json`:
  danh tính Git blob và SHA-256 byte của source/config; không hash CRLF working tree.
- `capture.cjs before|after` cần production server/API đang chạy với fixture riêng,
  `FRONTEND_E2E_PYTHON`, `MYSQL_TEST_URL`; dùng `READABILITY_BASE_URL` để chọn origin.
  Script reset và seed **chỉ schema thuộc harness**, không chạy trên DB dùng chung.
- Từ review bổ sung ngày 09/12, mặc định mỗi lần chạy tạo một thư mục **mới** dưới
  `build/readability-captures/` (đã ignore), in đường dẫn qua `evidenceDirectory`.
  Không ghi mặc định vào thư mục ảnh lịch sử này. `READABILITY_EVIDENCE_DIR` chỉ
  được trỏ tới đường dẫn chưa tồn tại; thư mục/file đã có (kể cả thư mục rỗng) bị
  từ chối trước khi mở browser hoặc reset fixture. Mỗi phase dùng thư mục riêng.
  Giữ capture lỗi/partial để chẩn đoán; muốn chạy lại, dùng một thư mục mới.
- Ví dụ từ repository root, sau khi chuẩn bị API/MySQL fixture riêng:

  ```powershell
  Remove-Item Env:READABILITY_EVIDENCE_DIR -ErrorAction SilentlyContinue
  node docs/evidence/issue-118/capture.cjs after
  ```

  Kiểm tra output mới trước khi chọn ảnh/JSON để bổ sung bằng chứng có ngày tháng.
  Không chép đè ảnh, browser JSON hoặc checksum lịch sử bằng một lượt capture mới.

- Regression: `npm --workspace src/frontend run test:e2e:api -- readability.spec.ts staff-detail-layout.spec.ts`.
  Chạy đầy đủ suite liên quan theo kế hoạch; cần MySQL disposable và API build.

## Review, CI và trạng thái Issue

- Review là **AI self-review** trên diff/caller/source/tests/evidence; không có công cụ
  review độc lập khả dụng. Superpowers không có trong catalog/skill roots, đã dùng
  quy trình tương đương và không tuyên bố đã invoke các skill không có.
- Graph repo chính cũ hơn base; đã đối chiếu source worktree, không tạo index.
- Kết quả trong tài liệu là local, không phải CI hay hiệu năng deployed. CI phải xem
  riêng trên head cuối của PR, gồm cả workflow push và pull_request trùng lặp.
- PR draft dùng `Refs #118`: Issue yêu cầu review/merge trước đóng. Không merge/deploy
  hoặc tự đóng Issue trong nhiệm vụ này.
