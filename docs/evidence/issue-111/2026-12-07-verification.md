# Kiểm chứng Issue #111 — 07/12/2026

## Danh tính và phạm vi

- Base đã fetch: `e4da7fa6cab4d3cc44fdcf100d3c4f97dfaf9e03` (`origin/develop`).
- Nhánh: `feature/issue-111-staff-profile`; implementation: `adfde09`; bản vá audit: `47b6e2f`.
- Node **24.19.0**, npm **12.2.0**; Python **3.11.4** trong `.venv` riêng;
  MySQL **8.4.11**, Chromium **156.0.8078.4**, Playwright **1.64.0**, Windows.
- Build: `NEXT_PUBLIC_APP_MODE=api`, `API_UPSTREAM_URL=http://127.0.0.1:8101`;
  ứng dụng test tại loopback 3101; MySQL container riêng tại loopback 33111.
- Schema harness sau Alembic: `20261127_1200_quota_acct_merge`; không có migration mới.
- Git blob `StaffProfile`: `9bb30de21dddcb49d8c4ec4155413510368f9959`;
  provider giữ nguyên: `26c17785410c425c997182160c88fb15d8fc53fa`;
  `next.config.ts` giữ nguyên: `217cb60d971c2a650515e95256c5af57b08a964b`.
- Giữ nguyên thay đổi `.gitignore` của người dùng ở repo chính và các worktree khác.

## Kết quả quan sát mới

| Kiểm tra                       | Lệnh/phạm vi                                                                                                              | Kết quả                                                                      |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Test-first                     | Vitest `staff-profile.test.tsx` trước implementation                                                                      | RED: thiếu import route `/staff/profile`                                     |
| Component/session/guard/layout | Vitest bốn file profile/layout/route-guard/api-session                                                                    | 57 passed                                                                    |
| Toàn bộ frontend               | `vitest run --config src/frontend/vitest.config.ts --maxWorkers=2`                                                        | 45 files, 539 passed                                                         |
| Định dạng/lint/typecheck       | workspace `format:check`, `lint`, `typecheck`                                                                             | Passed                                                                       |
| Production build API           | workspace `build` với env nêu trên                                                                                        | Passed; route `/staff/profile` có trong build                                |
| API E2E menu                   | `playwright.api.config.ts portal-navigation.spec.ts`, desktop + mobile                                                    | 24 passed                                                                    |
| API E2E hồ sơ                  | `playwright.api.config.ts staff-profile.spec.ts`, desktop + mobile                                                        | 10 passed (1.4m), 0 retries/global errors                                    |
| MySQL auth                     | collect và chạy `test_auth_endpoints`, `test_auth_http`, `test_auth_failures`, `test_auth_concurrency`, `--require-mysql` | 55 collected; 54 passed, 1 failed ở lượt đầu; test lỗi chạy riêng lại passed |
| Python quality                 | Black/Ruff trên các root backend/load/backup/offhost theo CI, thêm toàn bộ rollout tooling/test; Pyright toàn project     | Black: 452 + 52 files unchanged; Ruff passed; Pyright 0 errors/warnings      |
| Rollout unit family            | Toàn bộ `tests/backend/unit/test_rollout*.py`                                                                             | 197 passed                                                                   |
| npm audit                      | `npm audit --package-lock-only --json`                                                                                    | 0 vulnerabilities sau vá minimatch 11.0.10                                   |
| Python audit                   | pip-audit 2.10.1 với `requirements.txt`, `requirements-offhost.txt`, `requirements-dev.txt`, `--no-deps --disable-pip`    | Không có lỗ hổng đã biết                                                     |
| Advisory policy                | `check_dependency_advisories.py` với cả hai báo cáo và exceptions hiện có                                                 | Approved, 0 findings, 0 exceptions                                           |

Báo cáo RED E2E lần đầu được giữ tại `2026-12-07-initial-e2e-summary.json` (32 passed,
2 failed). Hai lỗi là assertion login fixture kỳ vọng 200 nhưng nhận 403 vì thiếu Origin;
đã sửa fixture theo hợp đồng auth, không sửa backend hay nới assertion. Lượt chạy đó nạp
source test trước khi sửa. Báo cáo GREEN hồ sơ được lưu riêng sau lượt chạy cuối.

Lượt frontend toàn bộ đầu tiên có 9 lỗi timeout/query khi chạy nhiều worker đồng thời
với build và Python; chạy lại hai worker cho 539/539 passed. Không đổi timeout/assertion.
MySQL test `test_account_lock_timeout_is_service_error_and_cleans_transaction` nhận 503
thay vì 200 ở lần login sau khi nhả khóa, với ngưỡng 50ms. Chạy riêng lại nguyên test:
1 passed trong 11.16s. Không thay đổi backend, test hay timeout; đây là giới hạn độ ổn định
của lượt kiểm chứng local, không tuyên bố lượt MySQL đầy đủ ban đầu xanh.

## Đối chiếu nghiệm thu và review

- STAFF duy nhất thấy hồ sơ; anonymous về login; STUDENT/ADMIN bị từ chối.
- Ba trường từ auth/me: họ tên, email, vai trò; không lộ ID, session marker hoặc credential
  trong card; không có control tự sửa hay trường khoa/chuyên môn giả định.
- Reload và login return được kiểm tra; account switch/focus revalidation, lỗi/thử lại và
  hết phiên được kiểm tra qua provider thật trong component test và API thật trong E2E.
- Menu active, breadcrumb, bàn phím Enter/Tab/Escape và không tràn ngang ở 320/390px,
  desktop 1280px. Menu portal cũ còn được kiểm tra ở nhiều breakpoint.
- Đã mở và kiểm tra ảnh desktop/mobile bằng mắt. Các ảnh dùng tài khoản hư cấu, không
  chứa mật khẩu/cookie/private log. Chưa kiểm chứng Safari, Firefox hay thiết bị vật lý.
- Review là **AI self-review** dựa trên diff so với base, call paths, test, ảnh và staged
  diff; không khẳng định có reviewer độc lập. Superpowers không có trong catalog/skill roots;
  đã dùng quy trình tương đương. CodeGraph repo chính cũ hơn các thay đổi menu nên đã đối
  chiếu source worktree; không tạo index.
- Chưa merge hoặc deploy. Issue yêu cầu merge trước đóng nên PR dùng `Refs #111`.
  CI của head mới phải được xem riêng sau push; các số liệu trên là kết quả local.

## Ảnh

- [Desktop 1280px](profile-1280.png)
- [Mobile 320px](profile-320.png), [menu 320px](profile-menu-320.png)
- [Mobile 390px](profile-390.png), [menu 390px](profile-menu-390.png)

SHA-256 ảnh được lưu trong `screenshots.sha256`.
