# Hồ sơ sinh viên

Yêu cầu bổ sung trong bước review thủ công issue #20: chuyển thông tin sinh viên
khỏi trang chủ sang một mục sidebar riêng và thêm mã sinh viên, khoa, ngành, giới tính.

Xem [mô tả thay đổi và review issue #20](issue-20-change-description.md) để đối chiếu
phạm vi từng file, kết quả kiểm thử và thứ tự triển khai chung.

- Route `/profile`, sidebar “Thông tin sinh viên” có trạng thái đang chọn và breadcrumb.
- Trang chủ tập trung vào đặt lịch và lịch đã đặt. Mock cũng dùng route hồ sơ riêng.
- API `GET /api/v1/students/me` chỉ trả hồ sơ của STUDENT đang đăng nhập, không nhận ID
  hay query từ client. STAFF/ADMIN bị chặn; response thành công và lỗi dùng private,
  no-store và giới hạn thời gian request/query như các API cá nhân hiện có.
- Dữ liệu gồm id, name, email, role, student_code, faculty, major, gender. Không trả hash
  mật khẩu, trạng thái nội bộ hay hồ sơ người khác. Auth login/me giữ nguyên contract.
- Bốn trường mới cho phép NULL để giữ nguyên tài khoản cũ. UI hiện “Chưa cập nhật”;
  gender có MALE/FEMALE/OTHER/UNDISCLOSED, hiển thị Nam/Nữ/Khác/Không cung cấp.
- Các trường hồ sơ chỉ đọc. Sinh viên không được tự sửa thông tin hồ sơ, kể cả khi còn thiếu dữ liệu;
  chỉ admin được cập nhật qua chức năng quản lý tài khoản. Tài khoản sinh viên demo được
  nạp sẵn hồ sơ hư cấu đầy đủ từ manifest seed, không cần luồng tự nhập hồ sơ.
- Sinh viên có biểu mẫu [đổi mật khẩu cá nhân](password-change.md) riêng trên trang này.

Migration `20261017_2350_student_profile` nối tiếp `20261016_1200_audit_reqid128`,
thêm bốn cột nullable vào users và ràng buộc giá trị giới tính. Upgrade không thay
thông tin tài khoản cũ; downgrade từ chối nếu đã có dữ liệu hồ sơ để tránh mất dữ liệu.
Chạy Alembic upgrade head trước khi khởi động và đặt
`ACCEPTED_SCHEMA_REVISIONS=20261212_1200_support` theo `.env.example` hiện tại.
Đây là head hợp nhất quota và vòng đời tài khoản, bao gồm migration hồ sơ.

Với demo mới, manifest có đủ 30 hồ sơ hư cấu mang mã `DEMO-SV-`, được tích hợp từ
patch local của issue #112. Chạy lại seed giữ nguyên các trường hồ sơ đã có và quota
đang cấu hình. Với tài khoản cũ thiếu dữ liệu, ADMIN dùng
`PATCH /api/v1/admin/accounts/{account_id}`, gửi `expected_updated_at` hiện tại,
`Origin` hợp lệ và signed `X-CSRF-Token`. Sau khi cập nhật, sinh viên đọc kết quả qua
`GET /api/v1/students/me`.

Kiểm thử trên baseline hiện tại xác nhận cả hồ sơ đầy đủ và hồ sơ cũ thiếu dữ liệu
đều từ chối sinh viên tự ghi qua route hồ sơ hoặc route admin. Bài kiểm thử admin
kiểm tra CSRF, revision cũ bị từ chối và giá trị đã lưu đọc lại được bằng phiên sinh viên.
Xem [bằng chứng tích hợp issue #112](../evidence/issue-112/README.md) để đối chiếu
source, schema, lệnh kiểm chứng và ảnh desktop/mobile.

Harness E2E nạp hồ sơ hư cấu với mã TEST-STUDENT/TEST-OTHER, khoa/ngành kiểm thử,
giới tính Không cung cấp. Không dùng dữ liệu cá nhân thật. Bộ kiểm tra gồm API quyền
truy cập, thiếu dữ liệu, lỗi DB, migration nâng cấp/từ chối mất dữ liệu, UI thiếu dữ
liệu và E2E desktop/mobile qua sidebar, reload và đổi tài khoản.

Ảnh kiểm tra từ tài khoản hư cấu: [desktop](../evidence/student-profile/desktop.jpg),
[mobile — điều hướng](../evidence/student-profile/mobile-top.jpg),
[mobile — thông tin](../evidence/student-profile/mobile-details.jpg).

Kiểm chứng lịch sử local 18/10/2026: 118 unit/component, 66 mock E2E, 16 API E2E
desktop/mobile và 638 backend tests đều đạt; backend không skip, E2E không retry.
Hai production build API/mock, lint/format, TypeScript và Pyright đạt. Artifact
OpenAPI khớp bản xuất lại. Runtime dùng cửa sổ D+1…D+7; gửi trực tiếp D+8 bị chặn
ở availability và tạo lịch. Chưa commit/push/PR tại thời điểm ghi kết quả.
