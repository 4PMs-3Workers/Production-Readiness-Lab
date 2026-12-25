# Hồ sơ cá nhân nhân viên — Issue #111

## Hành vi và phạm vi

STAFF mở **Hồ sơ cá nhân** trong menu nhân viên hoặc truy cập `/staff/profile`.
Trang chỉ đọc họ tên, email và vai trò từ phiên đã được `auth/me` xác minh.
Nhân viên có biểu mẫu [đổi mật khẩu cá nhân](password-change.md) riêng bên dưới thông tin hồ sơ.
Không gọi `/students/me`, không chọn tài khoản bằng ID trên URL; các trường hồ sơ vẫn chỉ đọc.
Quản trị viên tiếp tục quản lý thông tin hồ sơ qua luồng ADMIN hiện có. Chức năng đổi mật khẩu
dùng API auth riêng, không bổ sung bảng hoặc migration.

`StaffPortalLayout` chọn section `profile`; `PortalShell` dùng section này cho menu,
`aria-current`, nhãn menu mobile và breadcrumb. Giữ nguyên `PortalNavigation` và CSS menu
thu gọn. `/staff/profile` được cho phép trong cả hai hàm kiểm tra đường dẫn trở lại sau login.
`StaffSessionGate` xử lý tải phiên, lỗi/thử lại, hết phiên và từ chối STUDENT/ADMIN.
`StaffProfile` không lưu bản sao danh tính; ẩn nội dung khi provider xác minh lại phiên.

## Bàn giao UX-07 và BIZ-03.4

Đã đối chiếu #120 (UX-07): chuông thông báo sẽ nằm cạnh account/logout và chỉ thay thế
link inbox sidebar sau khi luồng mới hoạt động. PR này giữ nguyên link thông báo, header,
CSS và thành phần account; hồ sơ là section độc lập `/staff/profile`.
BIZ-03.4 chưa có hợp đồng dữ liệu được cung cấp trong Issue #111; dữ liệu bổ sung cần
một thay đổi riêng sau khi hợp đồng đó được xác định. Không suy diễn khoa/chuyên môn từ
student profile hay dữ liệu demo. Các thay đổi tương lai cần giữ ranh giới phiên và menu mobile.

## Tự kiểm tra

1. Chạy ứng dụng ở chế độ API theo README; đăng nhập bằng tài khoản STAFF.
2. Mở `/staff/profile`: đối chiếu họ tên/email với tài khoản hiện tại; chỉ có ba trường chỉ đọc.
3. Reload; mở menu bằng bàn phím ở 320/390px; kiểm tra mục đang chọn và breadcrumb.
4. Để phiên hết hạn rồi reload: đăng nhập lại quay về hồ sơ. Đổi STAFF khác và xác nhận
   danh tính cũ không còn. Với cookie đổi ở tab khác, trở lại tab kích hoạt xác minh phiên.
5. STUDENT/ADMIN truy cập URL trực tiếp phải bị từ chối; khi chưa đăng nhập phải về login.

## Chạy kiểm thử tự động

Dùng Node 24.19.0, npm 12.2.0 và môi trường Python riêng theo repository.
Với MySQL 8.4 dùng riêng cho kiểm thử, thiết lập `MYSQL_TEST_URL` và `FRONTEND_E2E_PYTHON`.

```sh
npm ci
npm --workspace src/frontend run test -- --maxWorkers=2
npm --workspace src/frontend run format:check
npm --workspace src/frontend run lint
npm --workspace src/frontend run typecheck
NEXT_PUBLIC_APP_MODE=api API_UPSTREAM_URL=http://127.0.0.1:8101 npm --workspace src/frontend run build
npm --workspace src/frontend run test:e2e:api -- staff-profile.spec.ts portal-navigation.spec.ts
```

E2E dùng API thật và schema MySQL riêng qua harness hiện có; không mock endpoint nghiệp vụ.
Ảnh chỉ chứa tài khoản hư cấu của harness. Bằng chứng quan sát mới được ghi riêng trong
`docs/evidence/issue-111/2026-12-07-verification.md`; kết quả cũ không đại diện cho CI của PR.
