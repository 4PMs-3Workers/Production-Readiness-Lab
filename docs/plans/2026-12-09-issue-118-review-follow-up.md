# Issue #118 — xử lý review ngày 09/12/2026

Nguồn: review `6253480811` của nhóm trưởng trên PR #138, head được review
`2cf881594077c6c87d446edfb6e52e6daee3c8f3`. Không thay đổi tiêu chí A/B/C đã chốt.

## Đồng bộ và chống tái diễn CI

- Fast-forward nhánh local đến đúng head remote, giữ hai commit phản hồi review cũ.
- Merge `origin/develop` tại `da55904f9fb19a3548043e669ad42020e7c670bb` vào feature;
  không rebase lịch sử đã push. Commit merge: `37c5264`.
- Mang theo #136: regression riêng cho thao tác mở menu **trước** notification
  breakpoint trễ. Giữ test này; không dùng E2E wait để thay thế regression.
- Mang theo #137: fixture/regression worker tách correctness khỏi deadline budget,
  cùng sửa đồng bộ form admin. Không nới timeout production hoặc assertion deadline.
- Graph repo chính cũ hơn source hiện tại; chỉ dùng định hướng, đối chiếu source worktree.
  Không tạo index. Các skill Superpowers vẫn không có; dùng quy trình tương đương.

## Phần 1 — kiểm chứng breakpoint rồi bỏ wait thừa

- File: `tests/frontend/api-e2e/staff-profile.spec.ts`; giữ nguyên test component
  `tests/frontend/components/portal-navigation.test.tsx` từ #136.
- Chạy regression với source component cũ để ghi RED, khôi phục nguyên byte component,
  chạy source đã merge để ghi GREEN. Không commit source cũ hoặc trạng thái RED.
- Chỉ bỏ listener/wait bổ sung sau khi regression GREEN; chạy E2E profile/navigation
  và lặp ca resize trước đây lỗi với cùng assertion/timeout.
- Commit dự kiến: `test(frontend): verify resizing without breakpoint waits`.

## Phần 2 — sửa các khoảng trống của probe và capture

- File: helper readability, module đo DOM dùng chung với capture, browser probe tests,
  `docs/evidence/issue-118/capture.cjs`.
- TDD bằng DOM thật trong Chromium: placeholder sáng `#ddd`, text overflow ngang
  của chính nó/phần tử cha, clipping dọc của phần tử cha; giữ các positive controls.
- Đo placeholder của control rỗng, gồm alpha/opacity pseudo-element; dùng text ranges
  để đối chiếu biên clip của các ancestor. Không chỉ dựa vào page overflow.
- Chia sẻ cùng hàm đo giữa E2E helper và capture để tránh hai bản logic lệch nhau.
- Capture đọc `FRONTEND_E2E_PASSWORD` với cùng fallback hiện hành. Kiểm chứng bằng
  fixture MySQL thật dùng mật khẩu hư cấu **khác mặc định**, gồm cả ba đường đăng nhập.
- Cho capture chọn thư mục evidence riêng; không ghi đè ảnh/JSON ngày 08/12.
- Commit dự kiến: `test(ux): strengthen readability probes and capture configuration`.

## Kiểm chứng và bàn giao

- Node 24.x thực tế + npm 12.2.0, cài lockfile mới; Python `.venv` cô lập.
- Format/lint/typecheck/build, toàn frontend component/unit, E2E helper/probe và các
  luồng profile/navigation/readability liên quan. Audit toàn bộ lock roots.
- Black/Ruff/Pyright, toàn rollout unit family; collect/run worker integration family
  sau đồng bộ vì nó liên quan trực tiếp failure CI lịch sử.
- Lưu supplement ngày 09/12 với lệnh, source identities, RED/GREEN và hình mới;
  giữ nguyên evidence cũ. Source/config hashes dùng byte Git blob.
- Push nhánh hiện tại, cập nhật PR #138 và phản hồi review bằng tiếng Anh. Đọc mọi
  workflow của head cuối, gồm push duplicates; tải log/artifact thật trước khi sửa CI.
- Giữ draft, không merge PR/deploy, không tự đóng Issue. Không dùng retry, skip hoặc
  timeout toàn cục để che failure; ghi rõ observed và unverified.
