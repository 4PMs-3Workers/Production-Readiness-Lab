# Chuẩn bị target, khởi động và nhận diện lần chạy

Trở về [mục lục/persona](README.md). Các lệnh shell dưới đây dành cho Bash trên
Linux/WSL có môi trường lab được cấp phép; chạy từ gốc repository. Không trộn cú
pháp `$VARIABLE` của Bash với `$env:VARIABLE` trong PowerShell. Quy trình này dùng
API/worker native và Next.js, không thao tác project Compose đang có của người khác.

## 1. Nguồn và điều kiện sẵn có

```sh
git status --short
git rev-parse HEAD
git rev-parse HEAD:src/backend/app/demo/dataset.json
git rev-parse HEAD:src/backend/app/demo/scenarios.json
python --version
node --version
```

Cần checkout được review, không có sửa đổi nguồn chưa ghi nhận; Python 3.11+,
MySQL **8.4/InnoDB**, Node **24.x** theo `package.json`, npm **12.2.0** và một server
MySQL lab cô lập đã được operator cấp quyền. Cổng 8000/3100 phải chưa bị chiếm bởi
dịch vụ khác. Người chạy phải được phép tạo một database UUID mới trên server đó.
Không dùng tài khoản sinh viên thật, database hiện hữu hoặc credential vận hành
production. Quyền provision/reset nằm ở operator, không nằm ở ADMIN của ứng dụng.

```sh
python -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements-dev.txt
python -m pip install -e .
npm exec --yes --package=npm@12.2.0 -- npm ci
```

Ghi lại HEAD đầy đủ, Git blob của hai manifest, phiên bản toolchain và ngày giờ
chạy vào checklist. Không lấy trạng thái CI của một SHA khác làm kết quả lần này.

## 2. Cấu hình riêng, không ghi bí mật vào hướng dẫn

Chọn một UUID mới và thư mục **ngoài repo**, chỉ operator được truy cập:

```sh
umask 077
DEMO_DATABASE="prl_demo_scenarios_$(python -c 'import uuid; print(uuid.uuid4().hex)')"
DEMO_PRIVATE_DIR="$(mktemp -d "${TMPDIR:-/tmp}/prl-demo-guide-XXXXXX")"
DEMO_OWNER_FILE="$DEMO_PRIVATE_DIR/owner.json"
```

Đây là biến shell dành cho operator; chúng không tự đổi cấu hình ứng dụng.
Operator cung cấp cấu hình qua secret manager hoặc file môi trường riêng, rồi nạp
vào **đúng terminal**. Giá trị process environment ưu tiên hơn `.env`. Nếu có `.env`
cũ của target khác, không tiếp tục trước khi đối chiếu và thay bằng cấu hình lab.

| Terminal / nhóm biến                                                                             | Điều kiện phải kiểm tra riêng tư                                                                                                                     |
| ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Operator: `ENVIRONMENT`, `DATABASE_URL`, `DEMO_SEED_DATABASE`                                    | `local`; kết nối chọn chính xác UUID vừa tạo ở host/port lab được phép; `DEMO_SEED_DATABASE` bằng `DEMO_DATABASE`. Không in URL kết nối ra biên bản. |
| Operator: `DEMO_ADMIN_PASSWORD`, `DEMO_STAFF_PASSWORD`, `DEMO_STUDENT_PASSWORD`                  | Mật khẩu riêng 12–1024 ký tự đúng policy, chuyển qua kênh riêng. Không truyền bằng đối số dòng lệnh, không chụp màn hình trường mật khẩu.            |
| API và worker: `ENVIRONMENT`, `DATABASE_URL`                                                     | `local`; cùng host/port/database UUID, dùng credential runtime có quyền schema cần thiết theo runbook, **không dùng credential provision/reset**.    |
| API và worker: `APPLICATION_ORIGIN`, `COOKIE_SECRET`, `CSRF_SECRET`, `ACCEPTED_SCHEMA_REVISIONS` | Origin `http://localhost:3100`, secret riêng theo `.env.example`, pin duy nhất `20261212_1200_support`.                                              |
| Chỉ lab loopback HTTP: `COOKIE_SECURE`                                                           | `false` cùng `ENVIRONMENT=local`. Môi trường `demo`/`production` yêu cầu HTTPS và Secure cookie; không hạ các kiểm tra đó để chạy HTTP.              |
| Frontend build/start                                                                             | `NEXT_PUBLIC_APP_MODE=api`, `API_UPSTREAM_URL=http://127.0.0.1:8000`. Frontend proxy API cùng origin; không dùng mock để nghiệm thu dữ liệu thật.    |

Operator/runtime phải được cấp quyền từ trước theo [quyền và ownership](../demo-reset.md).
Đây là prerequisite hạ tầng, không phải cấp quyền bằng UI ADMIN. Không chỉnh dữ liệu
nghiệp vụ bằng SQL. Chỉ ghi host/port/tên UUID và schema pin đã kiểm tra, không ghi
username/password, URL database, token, owner secret, cookie, CSRF hay nội dung file riêng.

## 3. Fresh provision và receipt core

Giữ API/worker dừng, dùng **terminal operator** và đường dẫn owner chưa tồn tại:

```sh
python tools/scripts/provision_demo_target.py \
  --database "$DEMO_DATABASE" --ownership-file "$DEMO_OWNER_FILE"
```

Kỳ vọng exit 0, `operation=provisioned`, target/server UUID đúng, có receipt
`scenario.version=core-v1`. Lệnh đã tạo database mới, chạy migration chính thức,
base seed và core scenario initializer; **không chạy migration/seed lần nữa để reset**.
Không có `--with-routing` trong đường core. Owner proof phải ở trạng thái ready;
thất bại dở chừng không được tự nhận là target đã sẵn sàng.

Ngay sau provision, vẫn ngoại tuyến, có thể kiểm tra replay insert-only:

```sh
python tools/scripts/seed_demo_scenarios.py --database "$DEMO_DATABASE"
```

Kỳ vọng `replayed=true`, không ghi thêm dữ liệu. Receipt có `anchor`, `manifest_sha256`,
`configuration_sha256`, `plan_sha256`, `counts`, `appointments`, `free_slot`.
Lưu bản receipt riêng để tra ID, ngày/giờ và Q; không lấy ID/ngày của tài liệu làm
giá trị request. Với weekly window gốc và Q=3 có 35 lịch, 9 đề xuất; quota/config
khác có số lượng khác hợp lệ. Qua business midnight hoặc sau khi thao tác demo,
initializer có thể từ chối replay; dùng reset có ownership, không sửa receipt.

`seed_demo.py` độc lập vẫn là insert-only cho base. Trên một target scenario đã
khởi tạo và thay đổi acceptance, không mặc định rằng chạy lại base seed sẽ là no-op;
các kiểm tra xung đột vẫn có hiệu lực. Muốn reset, dùng quy trình riêng.

## 4. Khởi động đúng runtime

Nạp cấu hình **runtime** cho đúng target vào hai terminal riêng. Kiểm tra schema
trước khi mở API; startup API/worker không tự migrate hay seed:

```sh
python -m app.deploy schema
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --no-access-log
```

Terminal worker:

```sh
python -m app.worker
```

Terminal frontend, cùng cấu hình build/start:

```sh
export NEXT_PUBLIC_APP_MODE=api
export API_UPSTREAM_URL=http://127.0.0.1:8000
npm exec --yes --package=npm@12.2.0 -- npm --workspace src/frontend run build
npm exec --yes --package=npm@12.2.0 -- npm --workspace src/frontend run start -- --port 3100
```

Không khởi động worker/API thứ hai trên target chỉ để “thử lại” khi chưa xác định
process cũ. Chỉ mở browser tại `http://localhost:3100` sau kiểm tra dưới đây.

## 5. Checklist readiness và worker

```sh
curl --fail --silent --show-error http://127.0.0.1:8000/health/live
curl --fail --silent --show-error http://127.0.0.1:8000/health/ready
curl --fail --silent --show-error http://localhost:3100/login >/dev/null
```

- Liveness và readiness đều 200; readiness kiểm tra database và revision. Liveness
  đơn lẻ không chứng minh database tương thích. Không đổi accepted pin để che lỗi.
- Worker có `database_ok=true`, `phase=running`; cùng `worker_id` có ít nhất hai
  quan sát với `successful_scans` tăng, `last_successful_scan` cập nhật. Heartbeat
  đứng yên không đủ; đọc cả `failed_scans` và backlog trong [worker runbook](../change-proposal-expiry-worker.md).
- ADMIN A, STAFF A và STUDENT mới đăng nhập bằng credential được cấp riêng;
  UI hiển thị đúng vai trò. Đọc `/profile` không cho STUDENT sửa trường quản lý.
- Ghi lại trạng thái/HTTP code/thời điểm, không chép response auth hay browser storage.

Nếu dùng deployment Linux/HTTPS/Compose có sẵn, dùng [runbook release](../serialized-release-rollback.md)
và kiểm tra gateway của chính deployment đó. Compose mặc định chọn database `prl`,
**không** phải target reset UUID; không áp dụng các lệnh reset ở đây cho mặc định đó.
Buổi native này không chứng minh gateway/TLS/SLO hay khôi phục vận hành #53/#54.
