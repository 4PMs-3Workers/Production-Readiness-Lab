# HUSBridge · Cổng tư vấn sinh viên

**Production Readiness Lab** là dự án đặt lịch tư vấn trên web và điện thoại. Sinh viên tìm người tư vấn theo nhu cầu và chuyên môn, chọn giờ trống và theo dõi lịch hẹn. Nhân viên quản lý lịch được giao, còn quản trị viên cấu hình dịch vụ và phân công người tư vấn.

[Đăng nhập trên web](https://husbridge.id.vn/login) · [Chạy trên máy cá nhân](#chạy-trên-máy-cá-nhân) · [Tài khoản dùng thử](#tài-khoản-dùng-thử) · [Ứng dụng di động](src/mobile/README.md) · [OpenAPI](docs/api/openapi.yaml)

## Tài khoản dùng thử

Đăng nhập tại **[husbridge.id.vn/login](https://husbridge.id.vn/login)** bằng một trong hai tài khoản thuộc [bộ dữ liệu mẫu](src/backend/app/demo/dataset.json). Mỗi tài khoản có mật khẩu dùng thử riêng trên website. Khi chạy trên máy cá nhân, dùng mật khẩu trong [tệp `.env` local](#4-đăng-nhập-trên-máy-cá-nhân).

| Vai trò   | Họ tên          | Email đăng nhập                    | Mật khẩu dùng thử |
| --------- | --------------- | ---------------------------------- | ----------------- |
| Sinh viên | Đinh Hà My      | `my.dinh@demo.example.invalid`     | `Demo-My-2026`    |
| Nhân viên | Hoàng Gia Khánh | `khanh.hoang@demo.example.invalid` | `Demo-Khanh-2026` |

1. **Sinh viên** mở **Đặt lịch tư vấn**, chọn **Kế hoạch học tập và tiến độ tốt nghiệp → Hoàng Gia Khánh**, chọn giờ trống rồi xác nhận.
2. **Nhân viên** mở [Lịch được giao](https://husbridge.id.vn/staff/appointments) và kiểm tra cuộc hẹn vừa tạo.
3. **Sinh viên** mở [Lịch đã đặt](https://husbridge.id.vn/appointments) để đối chiếu. Sau khi thử, hãy hủy lịch mình vừa tạo nếu còn trong thời hạn cho phép.

> Hai tài khoản dùng thử là tài khoản công khai. Người khác có thể xem lịch và thông báo trên đó. Chỉ nhập dữ liệu giả, không đổi mật khẩu và không sửa lịch của người khác. Để thử cả hai vai trò cùng lúc, mở một cửa sổ thường và một cửa sổ ẩn danh.

## Chạy trên máy cá nhân

Cần Git, Docker chạy Linux containers và Docker Compose có hỗ trợ `include`. Dùng PowerShell hoặc Bash. Chỉ bước tạo `.env` cần Python 3 trên máy. Nếu máy chỉ có lệnh `python3`, dùng lệnh đó thay cho `python`.

### 1. Tải mã nguồn

```sh
git clone --branch main https://github.com/4PMs-3Workers/Production-Readiness-Lab.git
cd Production-Readiness-Lab
```

### 2. Tạo cấu hình local

Chạy một lần trên bản clone mới. Lệnh tạo ngẫu nhiên bốn mật khẩu MySQL, hai khóa bảo vệ phiên và ba mật khẩu đăng nhập local theo vai trò. Chế độ `x` dừng nếu đã có `.env`, tránh ghi đè cấu hình của bạn.

```sh
python -c "
from pathlib import Path
from secrets import token_hex

values = {}
for key in ('DEMO_STUDENT_PASSWORD', 'DEMO_STAFF_PASSWORD', 'DEMO_ADMIN_PASSWORD',
            'MYSQL_ROOT_PASSWORD', 'PRL_MIGRATION_PASSWORD', 'PRL_RUNTIME_PASSWORD',
            'PRL_SEED_PASSWORD', 'COOKIE_SECRET', 'CSRF_SECRET'):
    values[key] = token_hex(32)

with Path('.env').open('x', encoding='utf-8') as file:
    for key, value in values.items():
        print(key, value, sep='=', file=file)
"
```

Nếu đã có `.env`, đối chiếu với [`.env.example`](.env.example). Giữ nguyên mật khẩu của volume MySQL hiện có. Không commit `.env` hoặc chia sẻ mật khẩu trong tệp.

### 3. Khởi tạo MySQL và chạy ứng dụng

```sh
docker compose config --quiet
docker compose build api frontend
docker compose --profile operations run --rm migrate
docker compose exec -T mysql bash /opt/prl/apply-grants.sh
docker compose --profile seed run --rm seed
docker compose up -d --wait
docker compose ps -a
```

Mở [trang đăng nhập](http://localhost:8080/login) và [kiểm tra API](http://localhost:8080/health/ready). API sẵn sàng khi trả HTTP `200`. Container `schema` chạy kiểm tra một lần nên trạng thái `Exited (0)` là bình thường.

| Tình huống                                     | Cách xử lý                                                                                        |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Muốn dừng rồi chạy lại                         | Dùng `docker compose stop`, sau đó `docker compose up -d --wait`. Giữ volume để bảo toàn dữ liệu. |
| Cổng 8080 đã có dịch vụ khác                   | Thêm `PRL_HTTP_PORT=8081` vào `.env`, chạy lại Compose và mở `http://localhost:8081/login`.       |
| Web mở được nhưng API chưa sẵn sàng            | Kiểm tra `docker compose logs --tail 60 api mysql gateway` và kết quả bước migration, cấp quyền.  |
| Đăng nhập được nhưng danh sách nhân viên trống | Kiểm tra phân công khoa, ngành và nhu cầu tiếp nhận theo hướng dẫn bên dưới.                      |

### 4. Đăng nhập trên máy cá nhân

Bộ [dữ liệu mẫu](src/backend/app/demo/dataset.json) tạo 30 sinh viên, 10 nhân viên và 2 quản trị viên. Tại [localhost:8080/login](http://localhost:8080/login), dùng email dưới đây và lấy mật khẩu tương ứng trong tệp `.env` vừa tạo. Chạy lại `seed` không đặt lại mật khẩu của tài khoản đã tồn tại.

| Vai trò                     | Email local                                    | Biến trong `.env`       |
| --------------------------- | ---------------------------------------------- | ----------------------- |
| Sinh viên · Nguyễn An Nhiên | `nhien.nguyen@demo.example.invalid`            | `DEMO_STUDENT_PASSWORD` |
| Nhân viên · Lê Thu Hà       | `ha.le@demo.example.invalid`                   | `DEMO_STAFF_PASSWORD`   |
| Quản trị viên               | Tài khoản có vai trò `ADMIN` trong dữ liệu mẫu | `DEMO_ADMIN_PASSWORD`   |

## Thử đặt lịch trên máy cá nhân

Dữ liệu cơ bản đã có năm nhu cầu tư vấn và giờ phục vụ. **Quản trị viên cần thiết lập phân công cho lần đặt đầu tiên** trên database mới. Tên khoa dạng văn bản trong hồ sơ chưa đủ để hệ thống ghép lịch.

1. **Quản trị viên** mở [Khoa và phân công tư vấn](http://localhost:8080/admin/routing). Tạo khoa Toán - Cơ - Tin học và ngành Khoa học máy tính trực thuộc nếu chưa có. Trong **Phân công tài khoản**, gán khoa và ngành này cho An Nhiên rồi lưu.
2. Vẫn dùng tài khoản **quản trị viên**, chọn nhân viên Lê Thu Hà. Đánh dấu khoa vừa tạo trong **Các khoa được phân công**. Ở **Thêm phạm vi chuyên môn**, chọn cùng khoa, ngành và nhu cầu **Định hướng nghề nghiệp và thực tập**, bấm **Thêm phạm vi** rồi lưu.
3. **An Nhiên** chọn **Đặt lịch tư vấn → Định hướng nghề nghiệp và thực tập → Lê Thu Hà**. Chọn một giờ trống trong tương lai, xác nhận rồi mở **Lịch đã đặt** để kiểm tra.
4. **Thu Hà** mở [lịch được giao](http://localhost:8080/staff/appointments), tìm đúng buổi tư vấn và đề nghị chuyển sang giờ khác.
5. **An Nhiên** mở thông báo, chấp thuận đề nghị và đối chiếu giờ mới ở cả hai tài khoản. Nếu muốn thử hủy lịch, chọn một lịch còn trong thời hạn cho phép hủy.

<details>
<summary>Xem ảnh minh họa màn hình đặt lịch trên web</summary>

![Sinh viên chọn nhu cầu ở bước đầu của quy trình đặt lịch](docs/evidence/issue-118/after-booking-1024.png)

</details>

Nếu không tìm thấy nhu cầu phù hợp, sinh viên có thể [gửi đề nghị hỗ trợ](docs/tasks/support-intake.md). Đề nghị này chưa chiếm giờ hoặc hạn mức đặt lịch. Xem thêm [quy tắc phân công](docs/tasks/demo-routing.md) và [kịch bản demo nhiều vai trò](docs/tasks/demo-walkthrough/README.md).

## Kiến trúc

```mermaid
flowchart LR
    Browser["Trình duyệt"] --> Gateway["Nginx"]
    Mobile["Expo / React Native"] -->|HTTPS| Gateway
    Gateway -->|Web| Web["Next.js / React"]
    Gateway -->|/api/v1| API["FastAPI"]
    API --> DB[("MySQL 8.4 / InnoDB")]
    Worker["Worker Python"] --> DB
    API -.-> Collector["OpenTelemetry Collector"]
    Worker -.-> Collector
    Gateway -.-> Collector
    Collector -.-> Metrics["Prometheus"]
    Collector -.-> Logs["Loki"]
    Collector -.-> Traces["Tempo"]
    Metrics --> Alert["Alertmanager"]
    Metrics --> Grafana
    Logs --> Grafana
    Traces --> Grafana
```

API và worker dùng chung mã nghiệp vụ trong [`src/backend`](src/backend). SQLAlchemy quản lý giao dịch, Alembic quản lý cấu trúc MySQL. Worker xử lý nhắc lịch và các đề nghị đổi lịch quá hạn. Phần giám sát trong sơ đồ chạy khi bật [cấu hình observability](docs/tasks/observability-foundation.md).

- **Đặt lịch đồng thời.** Giờ trống là kết quả tại thời điểm tra cứu. API kiểm tra lại quyền, hạn mức và xung đột trong giao dịch ghi. Khi gửi lại cùng yêu cầu, client giữ nguyên `Idempotency-Key` và nội dung để tránh tạo lịch trùng.
- **Đổi lịch.** Lịch `UPCOMING` và `CHANGE_PENDING` đều chiếm chỗ. Trong lúc chờ sinh viên phản hồi, hệ thống giữ giờ gốc và kiểm tra lại giờ mới khi sinh viên chấp thuận.
- **Hạn mức và thời gian.** Quản trị viên đặt hạn mức trong `service_settings.max_active_appointments`. Giá trị ban đầu là 3. Hệ thống lưu thời điểm theo UTC và hiển thị theo múi giờ nghiệp vụ, mặc định `Asia/Ho_Chi_Minh`.

<!-- current-schema-revision:start -->

Phiên bản schema hiện tại của ứng dụng là `20261224_1200_rooms`.

<!-- current-schema-revision:end -->

Mốc lịch sử `20261016_1200_audit_reqid128` mở rộng mã yêu cầu trong nhật ký. Khi nâng cấp, xem [hướng dẫn migration](docs/tasks/database-migrations.md) và kiểm tra phiên bản thực tế của database trước khi phát hành.

## Phát triển và kiểm thử

Web và mobile dùng chung npm workspace. Dùng Node.js `24.19.0` theo [`.nvmrc`](.nvmrc) và npm `12.2.0` theo [`package.json`](package.json). Chạy `npm ci` một lần ở thư mục gốc.

| Thành phần                                            | Khởi chạy khi phát triển                                               | Kiểm thử                                                    |
| ----------------------------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------- |
| [Web](src/frontend)                                   | `npm --workspace src/frontend run dev`                                 | `npm --workspace src/frontend run test`                     |
| [Mobile](src/mobile/README.md)                        | `npm --workspace src/mobile run start`                                 | `npm --workspace src/mobile run test`                       |
| [API](docs/tasks/fastapi-bootstrap.md)                | `python -m uvicorn app.main:app --app-dir src/backend --no-access-log` | `python -m pytest tests/backend/unit -q`                    |
| [Worker](docs/tasks/change-proposal-expiry-worker.md) | `python -m app.worker`                                                 | `python -m pytest tests/backend/unit/test_worker_cli.py -q` |

Để chạy trực tiếp ngoài Docker, tạo môi trường Python 3.12, cài `python -m pip install -r requirements-dev.txt` và `python -m pip install -e .`. Cấu hình `DATABASE_URL` và `APPLICATION_ORIGIN` theo [hướng dẫn API](docs/tasks/fastapi-bootstrap.md), sau đó cấu hình [web kết nối API thật](docs/tasks/frontend-api-integration.md). File `.env` tối thiểu ở trên dành riêng cho Compose.

Các bài kiểm thử tích hợp cần MySQL 8.4 riêng. Chỉ đặt `MYSQL_TEST_URL` trỏ tới máy chủ kiểm thử cho phép tạo và xóa schema. Chạy cùng bộ kiểm tra backend với CI bằng lệnh sau.

```sh
python -m pytest tests/backend tests/load tests/slo -m "not load" -q --require-mysql
```

Trên điện thoại, sao chép [`src/mobile/.env.example`](src/mobile/.env.example) thành `src/mobile/.env.local` trước khi mở Expo Go. Nếu muốn thử trên server riêng, đặt cả hai biến origin về địa chỉ HTTPS mà điện thoại truy cập được. Thao tác trên cấu hình mặc định sẽ ghi vào dữ liệu của website.

## Phát hành và vận hành

1. **Nhánh làm việc → `develop`.** Mở PR và lấy approval độc lập cho commit cuối. Sau merge, [GitHub Actions](.github/workflows/release.yml) đọc digest ổn định từ staging, kiểm tra schema, kiểm thử image, xuất bản lên GHCR và triển khai lên stack `prl-staging` trên EC2.
2. **`develop` → `main`.** Chờ job `staging` thành công và kiểm tra phiên bản đã chạy. Tạo PR từ đúng commit đó, chờ CI và approval rồi chọn **Create a merge commit**. Dịch vụ `prl-main-sync` trên EC2 kiểm tra `main` khoảng 5 phút một lần và dùng lại image đã qua staging cho website.
3. **Sau phát hành.** Đối chiếu phiên bản, kiểm tra [readiness](https://husbridge.id.vn/health/ready), đăng nhập và kiểm tra lịch hẹn cũ. Nếu schema hoặc cấu hình thay đổi ngoài phạm vi controller hỗ trợ, cần đánh giá migration và phương án khôi phục trước khi triển khai.

Bộ đồng bộ production là cấu hình riêng của EC2 hiện tại. Clone repository và chạy Docker local không kích hoạt phát hành. Quyền quản trị trong ứng dụng không cấp quyền quản lý máy chủ.

| Nhu cầu                                | Tài liệu                                                                                                                                                 |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hiểu nghiệp vụ và dữ liệu              | [Thiết kế hệ thống](docs/architecture/system-design.md) · [Cơ sở dữ liệu](docs/architecture/database-design.md) · [OpenAPI](docs/api/openapi.yaml)       |
| Kiểm tra phiên đăng nhập và phân quyền | [Xác thực](docs/tasks/session-authentication.md) · [Báo cáo vấn đề bảo mật](SECURITY.md)                                                                 |
| Theo dõi lỗi, độ trễ và cảnh báo       | [Hướng dẫn giám sát](docs/tasks/observability-runbook.md) · [Kịch bản kiểm thử tải](docs/tasks/reproducible-booking-load.md)                             |
| Phát hành và khôi phục                 | [CD staging](docs/tasks/staging-cd.md) · [Rollback](docs/tasks/serialized-release-rollback.md) · [Khôi phục MySQL](docs/tasks/mysql-recovery-runbook.md) |
| Đóng góp mã nguồn                      | [Quy ước viết mã](docs/other/CONVENTION.md) · [Git Flow](docs/other/GITFLOW.md) · [Quy tắc repository](AGENTS.md)                                        |
