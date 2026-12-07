# Bằng chứng tích hợp issue #112

Ngày kiểm chứng 07/12/2026. Nhánh tích hợp bắt đầu tại
`e4da7fa6cab4d3cc44fdcf100d3c4f97dfaf9e03`. Source ứng dụng và kiểm thử đã kiểm chứng
nằm trong `83a4d14fd7b0e6d102fc190f74a52d4f525dad18`; commit tiếp theo chỉ bổ sung ảnh.
Sau khi develop merge PR #127, nhánh delivery được chuyển lên
`15514dd2fded5c083664d8bd76678a3e619865a8` để nhận bản vá dependency và hướng dẫn repo.
So sánh Git xác nhận các file demo, manifest test và seed/profile integration test
giống hệt lượt local đã kiểm chứng. CI của head mới kiểm chứng tổ hợp với develop mới.
Định danh file theo Git blob, số test và checksum ảnh nằm trong
[verification.json](verification.json).

Bộ gốc là `issue-112-local-profiles.patch` do người dùng cung cấp, gồm bảy file,
SHA-256 `e0883b8128dfc99f9eb3abc2ed5f1aad7103af49fc09485a65380818fba6e611`.
Lần `git apply --check` đầu tiên báo xung đột vị trí với test quyền hồ sơ đã thêm
trên nhánh. Sau khi lưu test đó và đưa riêng file về nền develop, cả
`git apply --check` và `git apply` đều thành công. Test bổ sung được ghép trở lại.
Đối chiếu từng object JSON xác nhận cả 30 hồ sơ sinh viên khớp bộ gốc được cung cấp.

Manifest giữ 2 ADMIN, 10 STAFF, 30 STUDENT cùng cấu hình ban đầu
`max_active_appointments=3`. Loader yêu cầu head Alembic
`20261127_1200_quota_acct_merge`. Khi reseed, quota hiện tại được giữ nguyên.
Các quy tắc đối chiếu danh tính, xung đột dữ liệu và transaction của loader tiếp tục
được kiểm thử bằng bộ seed hiện tại.

| Kiểm chứng mới trên baseline tích hợp | Kết quả |
| --- | --- |
| Unit manifest | 43 passed, 0 failed, 0 skipped |
| MySQL seed và student profile | 39 passed, 0 failed, 0 skipped |
| Rollout unit family theo hướng dẫn repo | 197 passed, 0 failed, 0 skipped |
| Black theo phạm vi backend CI | 452 file đạt |
| Ruff, Pyright | Đạt, Pyright 0 lỗi và 0 cảnh báo |
| Production build API frontend | Next.js 16.4.6 đạt trên Node 24.18.0 và npm 12.2.0 |
| Visual desktop/mobile với demo seed thật | 1 test đạt, kiểm chứng cả hai viewport |

MySQL 8.4.11 chạy trong container và network mang UUID riêng. Fixture tạo schema
riêng, chạy Alembic upgrade head, seed, rồi dọn đúng tài nguyên của lượt chạy.
Kiểm thử seed so sánh bốn trường hồ sơ đã lưu với manifest và đọc lại qua phiên
sinh viên thật. Reseed giữ nguyên hồ sơ legacy thiếu dữ liệu, hồ sơ do admin sửa,
hash mật khẩu, lịch sử, timestamps, trạng thái vô hiệu hóa/xóa mềm và quota khác 3.
Snapshot trước/sau được so sánh; ca reseed hồ sơ cũng kiểm tra không có DML.

Kiểm thử quyền dùng cả hồ sơ đầy đủ và thiếu dữ liệu. Các phương thức ghi lên
`/students/me` trả 405; sinh viên ghi lên route admin trả 403 với CSRF hợp lệ.
Admin enrichment được kiểm tra CSRF, version precondition, dữ liệu lưu và kết quả
đọc bằng tài khoản sinh viên.

Các lệnh tương đương để kiểm chứng lại trong môi trường Python đã cài dependency
của repo và `MYSQL_TEST_URL` trỏ đến MySQL 8.4 riêng có quyền tạo schema.

```sh
python -m pytest tests/backend/unit/test_demo_seed_manifest.py -q
python -m pytest tests/backend/integration/test_demo_seed.py tests/backend/integration/test_student_profile.py -q --require-mysql
python -m pytest tests/backend/unit -k rollout -q
python -m black --check src/backend tests/backend tests/load tools/load tools/scripts/export_openapi.py tools/scripts/seed_demo.py tools/backup tools/infra/offhost
python -m ruff check src/backend tests/backend tests/load tools/load tools/scripts/export_openapi.py tools/scripts/seed_demo.py tools/backup tools/infra/offhost
pyright
```

Lượt local dùng wrapper Docker tại `build/issue47-followup-migration.py` để cấp
MySQL riêng cho các lệnh pytest. JUnit mới được lưu tại `build/issue112/` và được
trích xuất thành bản tổng hợp đã loại dữ liệu riêng trong `verification.json`.

Issue ghi nhận kết quả lịch sử 43 unit và 30 integration trên `167425d`.
Patch được cung cấp chứa bảy file code/test/docs; số liệu lịch sử lấy từ nội dung
issue. Các kết quả ở bảng trên là lượt chạy mới trên baseline tích hợp.
Trạng thái GitHub CI và review phải được đọc ở head mới nhất của PR liên kết
[issue #112](https://github.com/4PMs-3Workers/Production-Readiness-Lab/issues/112).

Ảnh được chụp bằng Playwright từ production build ở chế độ API, với schema mới
đã seed đủ 42 tài khoản. Người dùng hiển thị là persona hư cấu `DEMO-SV-001`.
Hai viewport đều kiểm tra dữ liệu trả qua API, không có control sửa trong thẻ hồ sơ,
PATCH bị từ chối, reload giữ dữ liệu và không tràn ngang. Cả hai ảnh đã được xem lại.
Lượt chụp đầu dừng vì Chromium chưa được cài; sau khi cài browser đúng phiên bản,
lượt chụp hoàn tất và đạt các kiểm tra trên.

Desktop có viewport 1440 × 1000. Mobile dùng thiết lập Pixel 7 của Playwright.
Ảnh chỉ chứa persona từ manifest `.invalid`.

![Hồ sơ demo trên desktop](desktop.png)

![Hồ sơ demo trên mobile](mobile.png)
