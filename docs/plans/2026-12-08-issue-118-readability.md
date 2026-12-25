# Issue #118 — UX-03 readability

## Thiết kế và phạm vi

- Base: `e788e318ed0f1b8bcbb1406c38592e014667bf27`, fetched `origin/develop`.
- Branch: `feature/issue-118-readability`; worktree riêng để giữ `.gitignore` local.
- A: tích hợp đúng sửa local `resultCard` → `historyCard` tại section chi tiết staff.
  Dùng padding/grid responsive hiện có; không viết lại card.
- B: tăng chữ phụ 9–12px trong portal/booking lên ít nhất 13px, dùng màu đủ
  tương phản 4.5:1 trên nền thật, kể cả selected/hover. Giữ menu compact đã merge.
- C: notification eyebrow dùng weight 700 trên font stack Arial hiện có, có
  line-height đủ cho dấu tiếng Việt. Không thay font toàn ứng dụng.
- Không đổi API, schema, quota, session, authorization hoặc nghiệp vụ.
- Graph repo chính chỉ dùng định hướng: source cũ hơn base, đã đối chiếu các file
  hiện tại trong worktree. Không tạo index.
- Superpowers không có trong catalog/skill roots; áp dụng quy trình tương đương.

## Các phần và commit dự kiến

1. `fix(staff): integrate full-width appointment detail card`
   - File: staff-appointments.tsx; test browser geometry liên quan.
   - Tích hợp class chính xác; kiểm chứng card bằng parent, inset 25/21px,
     grid 2/1 cột và không tràn ngang tại 1536/1024/390/320.
   - Chụp baseline trước thay đổi; chạy staff/proposal component tests và
     browser regression RED/GREEN; review staged diff rồi commit.
2. `fix(frontend): improve helper text contrast and Vietnamese eyebrow`
   - File: portal-shell.module.css, booking.module.css, notification-inbox.module.css;
     regression browser/contrast tests.
   - Kiểm tra từng foreground/background, selected/hover/placeholder, cỡ chữ,
     menu compact và zoom 200%; probe rendered glyphs bằng Chromium CDP Windows.
   - Dùng baseline và harness của phần 1; test trước, sửa CSS, chạy affected tests,
     format/lint/typecheck/build và browser regression trước commit.
3. `docs(ux): record issue 118 verification evidence`
   - File: docs/evidence/issue-118, cập nhật kế hoạch khi có phát hiện.
   - Lưu ảnh before/after 4 breakpoint, geometry/contrast/font/zoom evidence,
     source identities, lệnh và kết quả mới; giữ nguyên bằng chứng lịch sử.
   - Kiểm chứng toàn frontend và Python checks/rollout family theo AGENTS;
     collect/run MySQL bị ảnh hưởng khi khả dụng; audit mọi lock root.
   - AI review độc lập nếu có công cụ; nếu không, ghi rõ AI self-review.
   - Push feature branch; mở draft PR `develop`; kiểm tra mọi workflow trên head.

## Điều kiện hoàn thành và giới hạn

### Bổ sung kế hoạch sau khi kiểm chứng local

- Cổng E2E mặc định 3101/8101 bị một công việc khác sử dụng. Launcher/config riêng
  ngoài repository dùng 3118/8118, cùng fixture và Settings đã validate origin mới;
  giữ nguyên timeout/assertions và không dùng lại server của công việc khác.
- Hai suite proposal/notification hard-code origin, cả browser context phụ. Tách
  commit riêng `test(frontend): derive API origins from active test pages`.
  Typography độc lập đã có 40 E2E pass nên được commit trước khi suite harness kết thúc.
  Chỉ thay origin bằng URL trang hiện tại; không sửa expected
  status/CSRF/authorization/business assertions. Chạy lại đủ hai suite ở hai project.
- Probe cũ trong test card dùng ngưỡng 700px; sửa thành breakpoint thực tế 600px.
  Bốn kích thước nghiệm thu và expected inset/cột giữ nguyên.

- Đối chiếu đủ A/B/C và bằng chứng thực đo Windows Chromium; không suy rộng OS khác.
- Kết quả local khác CI; chỉ ghi check đã chạy. Tải logs/artifact thật nếu CI lỗi.
- Issue yêu cầu review và merge trước đóng. PR dùng `Refs #118`, không đóng Issue
  khi chưa merge; không merge/deploy trong nhiệm vụ này.
- Không có API review/chat attachment/running-summary trong tool catalog hiện tại.
