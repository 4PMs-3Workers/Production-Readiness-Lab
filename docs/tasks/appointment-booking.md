# API đặt lịch appointment

API này cho phép sinh viên tạo appointment sau khi xem availability và lấy lại chi tiết hiện tại của lịch thuộc mình. Availability chỉ là bản xem trước; slot được kiểm tra lại trong transaction tạo lịch.

## Tạo lịch

Gửi `POST /api/v1/appointments` bằng session của sinh viên. Request cần same-origin, cookie CSRF đã ký cùng `X-CSRF-Token`, và một `Idempotency-Key` từ 1 đến 128 ký tự không phải toàn khoảng trắng.

```http
POST /api/v1/appointments HTTP/1.1
Origin: https://portal.example.edu
Cookie: prl_session=<session>; prl_csrf=<signed-csrf-token>
X-CSRF-Token: <same-signed-csrf-token>
Idempotency-Key: 41d9ba9c-08e1-4b6d-a3e4-6ef3b00af744
Content-Type: application/json

{
  "purpose_id": "a20c5369-b321-4c20-948e-7a0053b3fa55",
  "staff_id": "cefc186e-b6cd-4f74-9fc5-28ef27c02eb8",
  "starts_at": "2026-10-17T01:00:00Z",
  "description": "Tôi muốn trao đổi về kế hoạch học tập."
}
```

`purpose_id`, `staff_id` và `starts_at` là bắt buộc. `starts_at` phải là chuỗi ISO 8601 có timezone (`Z` hoặc `±HH:MM`), giây và tối đa sáu chữ số thập phân; không nhận Unix timestamp dạng số/chuỗi số hoặc tự cắt phần lẻ vượt microseconds. API quy đổi thời điểm sang UTC để xác thực và so sánh. `description` có thể bỏ qua hoặc gửi `null` nếu nhu cầu không bắt buộc nội dung. Khi nhu cầu yêu cầu mô tả, thiếu, `null` hoặc chuỗi chỉ có khoảng trắng bị từ chối. Mô tả được lưu nguyên văn; khoảng trắng chỉ bị loại khi kiểm tra nội dung bắt buộc. Thiếu và `null` được xem là tương đương; chuỗi rỗng khác `null` trong hợp đồng idempotency. Request không nhận `student_id`, `ends_at`, trạng thái hoặc trường phụ khác.

Tạo mới trả `201 Created`:

```json
{
  "id": "4c87b8bb-0b2a-4a97-89e5-d20e6f1f21c8",
  "status": "UPCOMING",
  "created_at": "2026-10-16T02:14:33.123456Z"
}
```

## Điều kiện nghiệp vụ

- Student còn active/role `STUDENT`; staff còn active/role `STAFF`; purpose active và association của staff với purpose đang `is_accepting`. Không dùng identity/actor do client gửi.
- Duration lấy từ purpose lúc tạo, lưu snapshot; backend tính `ends_at`. Thay đổi duration của purpose không sửa lịch sử.
- Ngày đặt nằm trong D+1 đến D+`booking_horizon_days`, bao gồm hai biên, theo `service_settings.timezone` (default seed `Asia/Ho_Chi_Minh`), không theo timezone trình duyệt.
- Bắt đầu theo `start_step_minutes`, lấy đầu **từng service window** làm mốc. Toàn bộ buổi gặp nằm trong một window, không đi qua giờ nghỉ; không overlap staff unavailability.
- Chỉ `UPCOMING` và `CHANGE_PENDING` chiếm chỗ và quota, không phụ thuộc lịch ở tương lai hay quá khứ. Interval `[starts_at, ends_at)` cho phép hai lịch tiếp giáp, nhưng không cho phép student hoặc staff có lịch overlap.
- Pending change proposal giữ interval gốc; proposed interval chưa được giữ chỗ. Các luồng proposal/cancellation/outcome hiện có không bị thay đổi bởi audit Issue #14.
- Quota đọc từ `service_settings.max_active_appointments`; `3` chỉ là default của migration/seed. Thiếu, invalid hoặc không đọc được cấu hình trả `503`, **không fallback**. Hạ quota không hủy các lịch đã có.

## Idempotency và thử lại

Key được giữ nguyên như client gửi và được scope theo sinh viên. Bản ghi appointment giữ key và hash; key không tự hết hạn khi appointment còn được lưu. Retention lịch sử phải giữ key/hash tối thiểu 24 giờ; audit này không thêm tác vụ xóa lịch sử. Dùng key mới cho một ý định đặt lịch mới. Gửi lại cùng key với nội dung tương đương trả `200 OK` và receipt ban đầu. Cùng key với nội dung khác trả `409 IDEMPOTENCY_CONFLICT`.

Hash được tính từ đúng bốn trường nghiệp vụ: `purpose_id`, `staff_id`, `starts_at` và `description`. UUID dùng dạng chữ thường có dấu gạch nối; thời điểm được đổi sang UTC, có sáu chữ số phần thập phân và hậu tố `Z`. Các trường được serialize thành JSON UTF-8 với key đã sắp xếp, dấu phân cách gọn và Unicode không escape, rồi băm SHA-256. Key, request ID và dữ liệu kỹ thuật không tham gia hash. Hai timestamp biểu diễn cùng thời điểm UTC tạo cùng nội dung canonical; nội dung description được giữ nguyên, nên thay đổi khoảng trắng trong mô tả tạo hash khác.

Frontend phải giữ **cùng key và cùng body** cho đến khi biết kết quả cuối cùng. Nếu timeout, mất kết nối hoặc response không đến sau khi server đã commit, gửi lại đúng request đó. Không tạo key mới để thử lại một kết quả chưa rõ: key mới có thể tạo appointment thứ hai. Sau khi đã nhận lỗi nghiệp vụ cuối cùng và người dùng thay đổi lựa chọn, lần gửi mới cần key mới.

POST replay luôn trả receipt bất biến của lần tạo đầu: `id`, `status: "UPCOMING"` và `created_at` ban đầu. Ví dụ nếu lịch sau đó bị hủy, POST replay vẫn trả receipt `UPCOMING`; GET detail trả trạng thái hiện tại `CANCELLED`.

## Xem chi tiết hiện tại

`GET /api/v1/appointments/{appointment_id}` chỉ trả bản ghi có cả appointment ID và student ID khớp session hiện tại. ID không tồn tại và ID của sinh viên khác đều trả cùng `404 NOT_FOUND`.

```json
{
  "id": "4c87b8bb-0b2a-4a97-89e5-d20e6f1f21c8",
  "purpose_id": "a20c5369-b321-4c20-948e-7a0053b3fa55",
  "purpose_code": "ACADEMIC_ADVISOR",
  "purpose_name": "Tư vấn học tập",
  "staff_id": "cefc186e-b6cd-4f74-9fc5-28ef27c02eb8",
  "staff_name": "Cố vấn minh họa",
  "duration_minutes": 30,
  "starts_at": "2026-10-17T01:00:00Z",
  "ends_at": "2026-10-17T01:30:00Z",
  "description": "Tôi muốn trao đổi về kế hoạch học tập.",
  "location": null,
  "status": "UPCOMING",
  "created_at": "2026-10-16T02:14:33.123456Z",
  "cancelled_at": null,
  "cancel_reason": null
}
```

Response thành công và lỗi của hai endpoint có `Cache-Control: private, no-store`. Detail trả trạng thái hiện tại, thời lượng đã chụp tại lúc tạo, thời gian bắt đầu/kết thúc, description và location; không trả hash idempotency, audit metadata, session hay dữ liệu sinh viên khác.

## Lỗi ổn định

Lỗi dùng envelope chung và response có `X-Request-ID`, `X-Error-Class` cùng cache policy riêng tư:

```json
{
  "error": {
    "code": "BOOKING_CONFLICT",
    "message": "The requested appointment slot is no longer available",
    "request_id": "gateway-request-id"
  }
}
```

Các mã nghiệp vụ của thao tác tạo:

| HTTP | Mã | Ý nghĩa |
| --- | --- | --- |
| 409 | `BOOKING_CONFLICT` | Slot đã được đặt, bị nhân viên đánh dấu unavailable, nằm ngoài lịch phục vụ hoặc xung đột với lịch đang chiếm chỗ của sinh viên/nhân viên. |
| 409 | `BOOKING_QUOTA_EXCEEDED` | Số appointment `UPCOMING`/`CHANGE_PENDING` của sinh viên đã đạt `service_settings.max_active_appointments` (mặc định 3). |
| 409 | `IDEMPOTENCY_CONFLICT` | Key đã dùng cho nội dung canonical khác. |
| 404 | `NOT_FOUND` | Nhu cầu/nhân viên không còn đủ điều kiện; với GET, lịch không tồn tại hoặc không thuộc sinh viên hiện tại. |
| 422 | `VALIDATION_ERROR` | Body, key, timezone hoặc mô tả bắt buộc không hợp lệ. |
| 503 | `SERVICE_UNAVAILABLE` | Database/dependency lỗi, hết deadline hoặc retry bị cạn. Đây không phải kết quả xung đột nghiệp vụ; giữ key và body khi kết quả commit chưa rõ. |

Lỗi không chứa SQL, stack trace, secret, token hoặc description. Request không có session trả `401 INVALID_SESSION`; sai role/CSRF/origin trả `403` với mã auth phù hợp.

## Transaction và cạnh tranh

Trước khi đánh giá quota hoặc slot, service kiểm tra key đã commit để replay kể cả khi trạng thái appointment hiện tại đã thay đổi. Transaction tạo sau đó khóa singleton `service_settings` ở chế độ chia sẻ, rồi khóa các user student/staff theo thứ tự UUID byte tăng dần. Sau các khóa, service đọc `UTC_TIMESTAMP(6)` riêng, nạp lại eligibility, cấu hình, quota, unavailability và lịch đang chiếm chỗ, rồi xác nhận slot. Preview không khóa hoặc giữ chỗ.

Mỗi transaction đọc key hoặc tạo lịch áp dụng `DB_QUERY_TIMEOUT_SECONDS`, bao gồm flush và commit. Mỗi lần chờ khóa cấu hình hoặc account áp dụng thêm `DB_LOCK_TIMEOUT_SECONDS`. Các giới hạn này cùng chịu deadline request được lấy từ ASGI entry, trước cả xử lý route đồng bộ. Middleware giữ deadline sớm nhất đã có, không cấp lại một budget mới sau route resolution; budget đã hết phải trả `503` trước khi gọi nghiệp vụ. Retry không làm mới deadline tổng. Timeout phía ứng dụng trả `503 SERVICE_UNAVAILABLE` và giải phóng transaction; nếu xảy ra trong lúc commit, connection bị invalidate và service không tự thử lại thao tác ghi.

Một transaction ghi đồng thời appointment `UPCOMING`, một audit event `APPOINTMENT_CREATED` không chứa mô tả, và đúng hai notification cho sinh viên cùng nhân viên. Bất kỳ lỗi nào trước commit đều rollback cả ba loại ghi. MySQL deadlock `1213` và lock timeout `1205` được retry có giới hạn trong deadline request. Nếu kết quả commit không xác định, connection bị invalidate và service trả lỗi đã sanitize; service không tự chạy lại thao tác ghi. Client có thể gửi lại cùng key/body để xác định receipt đã commit hay chưa.

## Cài đặt và kiểm chứng

Integration tests cần MySQL 8.4. URL test không chỉ định database mặc định; user cần quyền tạo/xóa database vì mỗi test tạo schema riêng. Không trỏ test URL vào dữ liệu dùng chung.

```powershell
$env:MYSQL_TEST_URL = "mysql+asyncmy://test_user:test_password@127.0.0.1:3306"
python -m pytest tests/backend/integration/test_booking_concurrency.py tests/backend/integration/test_booking_failures.py tests/backend/integration/test_booking_service.py tests/backend/integration/test_booking_timeouts.py tests/backend/integration/test_booking_quota_configuration.py -q --require-mysql
```

Để chạy migration smoke test, cấu hình `DATABASE_URL` trỏ tới database migration riêng rồi chạy:

```powershell
python -m alembic upgrade head
python -m alembic current
python -m alembic heads
python -m alembic upgrade head
```

Bộ kiểm tra backend đầy đủ và kiểm tra OpenAPI được chạy từ thư mục gốc:

```powershell
python -m pip check
python -m black --check src/backend tests/backend tools/scripts/export_openapi.py
python -m ruff check src/backend tests/backend tools/scripts/export_openapi.py
python -m pyright
python -m pytest tests/backend tests/load -m "not load" -q --require-mysql --junitxml=build/backend-tests.xml
python tools/scripts/export_openapi.py
git diff --exit-code -- docs/api/openapi.yaml
```

Lệnh trên khớp required suite của CI: các bài tải NFR mang marker `load` là opt-in riêng và được deselect một cách tường minh, không phải silently skip acceptance tests. Booking concurrency (kể cả 50 students, quota, student overlap và cùng key) không mang marker `load`, nên vẫn chạy đầy đủ. CI dùng MySQL `8.4.11` và kiểm tra số test skip bằng 0. `--require-mysql` biến việc thiếu prerequisite thành lỗi thay vì skip. Race tests đồng bộ các request trước khi service lấy khóa, dùng session/cookie jar độc lập, và đọc invariant sau cùng bằng session mới. Các test mang marker `booking_stress` dùng deadline correctness hữu hạn 20 giây đã có sẵn; không phải bằng chứng latency/SLO với deadline production.

## Audit bổ sung ngày 08/12/2026 — Issue #14 đã đóng

### Baseline và dependency thực tế

Audit bắt đầu từ `origin/develop` tại `e788e318ed0f1b8bcbb1406c38592e014667bf27`, trong worktree riêng trên `feature/appointment-booking`; không sửa working tree khác đang có thay đổi chưa commit. Implementation gốc đã merge qua [PR17](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/17), merge SHA `6e5b2c4a421f40c2c9c776de005e9da980148318`. Không viết lại service/repository, không thêm schema migration và không thay đổi các API lifecycle được bổ sung sau Issue #14.

Đã kiểm tra GitHub REST `merged=true`, `base.ref=develop` và chạy `git merge-base --is-ancestor <merge-sha> e788e31` (exit 0) cho từng dependency, thay vì suy luận từ trạng thái Closed:

| Dependency | PR đã merge vào develop | Merge SHA |
| --- | --- | --- |
| #1 models | [PR2](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/2) | `cad8137cfde62c855f1e7d603b3d12d0c6709851` |
| #3 migrations | [PR9](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/9) | `cce3e89baf3075c286b47e0f212404ae8ffe73fd` |
| #4 FastAPI foundation | [PR11](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/11) | `e280f6e86a8d6f93ceb71243a5a5a69d1796f0e5` |
| #5 auth/CSRF/RBAC | [PR12](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/12) | `f33023fa6907ce2e3573b48ddb2a112d288f560b` |
| #13 catalog/availability | [PR16](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/16) | `4dd5a662c9b9cff619ffb12b3411ec561b41c33a` |
| #8 demo seed (manual only) | [PR28](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/28) | `0725df8daa8626049d8e8d17ee3ed1614e1965d4` |

Các handoff tương ứng có trong baseline. Metadata CI head cuối của các PR dependency và PR17 ghi success; đây không thay thế kết quả chạy mới bên dưới. REST reviews có approval cho PR2/9/11/12/28, nhưng **không có formal `APPROVED` cho PR16 hoặc PR17** (chỉ `COMMENTED`). Không tuyên bố điều kiện review lịch sử đã được chứng minh. Các ghi chú “chưa merge” trong handoff auth là dữ liệu lịch sử, không phải trạng thái develop hiện tại.

### Phát hiện và phạm vi sửa

Trust boundaries được kiểm tra: JSON/header/cookie không đáng tin từ client → shared session/role/CSRF/origin dependencies → service lấy student identity từ session → dữ liệu cấu hình/eligibility có thể đổi trong MySQL → DTO allowlist. Assets cần bảo vệ là quyền sở hữu lịch, consultation description, capacity/quota và audit/notification history. Các abuse case gồm truyền owner/actor, đọc foreign appointment, timestamp bị coercion, replay khác body và concurrent overbooking.

Phát hiện có tái hiện: `AwareDatetime` mặc định nhận số Unix, chuỗi số và tự cắt fractional digits vượt sáu, khác contract `date-time` và có thể làm mất khác biệt nội dung trước khi hash. Sửa bằng cách tái sử dụng bộ kiểm tra timestamp có offset/microseconds của proposal trong shared schema; booking bật strict validation, vẫn parse UUID/timestamp dạng chuỗi JSON. Proposal giữ nguyên quy tắc trước đó; không thay đổi timestamp trong lịch sử hoặc canonicalization của request hợp lệ.

Một khoảng trống deadline riêng cũng được tái hiện: factory xử lý synchronous route resolution trước khi middleware tạo một timeout đầy đủ mới, nên phần prelude bị loại khỏi tổng budget. Năm regression cases xác định đã fail trước sửa, rồi pass sau sửa: deadline phải được lấy trước resolver, middleware không được gia hạn deadline sớm hơn, và budget hết trong prelude phải trả private `503` trước khi gọi booking service. Factory nay lấy clock tại ASGI entry; middleware giữ deadline sớm nhất và từ chối budget đã hết. Budget này dùng monotonic clock; thời điểm quyết định nghiệp vụ vẫn là câu `SELECT UTC_TIMESTAMP(6)` riêng sau khi lấy locks. Không tăng timeout hoặc thay assertion deadline cũ. Diagnostic probes cho thấy prelude khoảng 0,14–0,16 giây, nhưng chưa chứng minh GC là nguyên nhân trực tiếp của timing failure trong lượt toàn bộ trước đó.

Bổ sung coverage cho eligibility từng điều kiện độc lập (không để account check che purpose/acceptance), student role/active đã đổi so với auth context cũ, bốn request cạnh tranh ở bốn slot khác nhau với quota mặc định 3, và slot bị sinh viên khác đặt sau availability preview. Request timestamp lỗi phải trả private `422`, không ghi appointment/audit/notification và không chiếm idempotency key; request hợp lệ tiếp theo vẫn tạo/replay đúng một bundle.

### Các tệp thay đổi

| Tệp | Mục đích |
| --- | --- |
| [Booking schema](../../src/backend/app/schemas/appointments.py) | Strict request, chặn coercion/lossy timestamp, giữ parser UUID/ISO hợp lệ. |
| [Common schema](../../src/backend/app/schemas/common.py) | Dùng chung offset/microsecond timestamp guard. |
| [Proposal schema](../../src/backend/app/schemas/change_proposals.py) | Tái sử dụng đúng guard cũ, không đổi nghiệp vụ. |
| [Appointment router](../../src/backend/app/api/appointments.py) | Mô tả replay, lỗi và current detail trong OpenAPI. |
| [Application factory](../../src/backend/app/factory.py) | Lấy deadline tại ASGI entry trước synchronous routing. |
| [Private middleware](../../src/backend/app/core/catalog_http.py) | Giữ deadline sớm nhất; từ chối budget đã hết trước business. |
| [Timestamp unit tests](../../tests/backend/unit/test_appointment_schemas.py) | Regression numeric timestamp và precision vượt microseconds. |
| [Deadline unit tests](../../tests/backend/unit/test_private_http_middleware.py) | Không gia hạn deadline có sẵn. |
| [Appointment HTTP tests](../../tests/backend/integration/test_appointments_api.py) | Budget còn/hết trong prelude; giữ nguyên assertion deadline cũ. |
| [Booking service tests](../../tests/backend/integration/test_booking_service.py) | Eligibility từng điều kiện độc lập và persisted side effects. |
| [Concurrency tests](../../tests/backend/integration/test_booking_concurrency.py) | Quota trên các slot riêng và preview bị đối thủ chiếm trước. |
| [Failure tests](../../tests/backend/integration/test_booking_failures.py) | Input lỗi không ghi dở hoặc chiếm idempotency key. |
| [OpenAPI](../api/openapi.yaml) | Artifact được regenerate từ API hiện tại. |
| [README](../../README.md) | Contract strict/quota và lệnh required CI suite. |
| [Handoff này](appointment-booking.md) | Rules, dependency evidence, decisions, verification và giới hạn. |

### Verification đã thực hiện và chuyển giao CI

Theo chỉ đạo sau cùng của người yêu cầu, **dừng chạy full suite local và chuyển phần xác minh toàn bộ sang GitHub Actions**. Không bỏ test, không nới assertion, không đổi timeout để lấy xanh. Kết quả authoritative cho head mới phải lấy từ [Backend models workflow](../../.github/workflows/backend-models.yml), gồm Black/Ruff/Pyright, MySQL 8.4.11, required suite `--require-mysql`, kiểm tra `skipped = 0` và so sánh OpenAPI artifact.

Các kết quả local sau là các lượt riêng, có test trùng nhau; không cộng chúng thành số test duy nhất:

| Nhóm | Kết quả quan sát |
| --- | --- |
| Booking baseline trước sửa, selection hiện có | 100 passed / 302,00s. |
| Timestamp regressions trước sửa | 6 failed đúng kỳ vọng RED; sau sửa, nhóm schema/canonicalization/proposal đạt 43 passed. |
| Focused booking/schema/OpenAPI/MySQL regression selection | 62 passed / 90,41s. |
| Budget regressions trước sửa | 5 failed đúng kỳ vọng RED. |
| Budget + deadline cũ + private middleware unit family | 31 passed / 13,11s, không đổi ngưỡng deadline cũ. |
| Appointment/private/staff/no-show HTTP regression group | 94 passed / 25,93s. |
| Đối chứng deadline family cũ | Base `e788e31`: 4 passed; code `28017ce`: 4 passed; không tái hiện failure khi chạy riêng. |
| Required suite sau clock fix, trước sửa local DB hostname | 502 passed, 1 failed, 7 deselected / 1069,43s; failure do scenario guard từ chối hostname local chưa nằm trong allowlist. Sửa alias, không sửa guard; scenario rerun đạt 1 passed / 19,23s. |
| Required suite local cuối | **Bị người yêu cầu dừng**: 288 passed, 7 deselected / 724,36s; exit do KeyboardInterrupt, **không phải full-suite pass**. |
| Full Black / Ruff / Pyright trên code mới | Black: 495 files unchanged; Ruff: passed; Pyright 1.1.407: 0 errors / 0 warnings. |
| Runtime/import/OpenAPI | Backend import từ checkout đúng; artifact khớp fresh export byte-for-byte; export rồi `git diff --exit-code -- docs/api/openapi.yaml` đạt trước đó. |
| Alembic CLI / connection policy | Upgrade, current, một head và re-upgrade đạt tại `20261127_1200_quota_acct_merge`; MySQL 8.4.11 / READ COMMITTED / UTC / strict modes đã query thật. |
| Dependency audits | npm 12.2.0 / Node 24.15.0: 0 findings; pip-audit 2.10.1 trên cả ba requirement roots: 0 vulnerabilities; advisory policy gate approved, không exceptions. |

Lệnh cho hai nhóm regression cuối:

```powershell
python -m pytest tests/backend/integration/test_appointments_api.py::test_booking_deadline_includes_synchronous_route_resolution tests/backend/integration/test_appointments_api.py::test_appointment_deadline_covers_post_and_get_work tests/backend/unit/test_private_http_middleware.py -q
python -m pytest tests/backend/integration/test_appointments_api.py tests/backend/unit/test_private_http_middleware.py tests/backend/integration/test_staff_availability_http.py tests/backend/test_vt070.py -q --require-mysql
```

Lưu ý lịch sử: hai lượt full-order trước clock fix đã ghi nhận một wall-clock failure (2,69–2,80s so với ngưỡng 2,5s), trong khi `503` và cleanup đều đúng. Các diagnostic prefix 178 cases có instrumentation không tái hiện và **không được coi là full verification** hoặc chứng minh GC là nguyên nhân. Một lần bootstrap local cũng phát hiện `PYTHONPATH` kế thừa từ image trỏ checkout cũ; pipeline đã sửa environment và giữ assertion provenance. Pytest dùng đúng checkout qua cấu hình pythonpath, đã kiểm chứng module paths. Có một Starlette TestClient deprecation warning ở local suite; không đổi dependency ngoài phạm vi để che warning.

### Review độc lập

Hai lượt review tĩnh độc lập bằng AI trên diff `e788e31...0fb2583` được tách biệt: **Standards: 0 vi phạm xác nhận, 1 heuristic nhẹ không chặn merge**; **Spec: 0 finding actionable**. Heuristic về hai phép giữ deadline sớm nhất được giữ có chủ đích ở owner/enforcer thay vì thêm abstraction cho hai vị trí có trách nhiệm khác nhau. Review đối chiếu convention, ownership/privacy, persisted side effects, budget ASGI và ngoại lệ no-show sau final response. Đây không phải formal approval trên GitHub và không thay thế runtime/CI evidence.

### Giới hạn vận hành

- Locking bảo vệ invariant khi mọi writer dùng cùng thứ tự settings/account locks. Ghi SQL trực tiếp bỏ qua service không được bảo đảm chống overlap bởi unique constraint.
- Không đo tải production, SLO, deploy hoặc diễn tập mất kết nối TCP thật trong audit này. Lost-response/commit-failure tests inject lỗi có kiểm soát trên transaction MySQL thật.
- Lượt local required suite dùng MySQL 8.4.11 với data directory tmpfs riêng để giảm chi phí I/O của schema-per-test. `innodb_flush_log_at_trx_commit=1` và `sync_binlog=1` giữ nguyên; không thay đổi assertion, isolation hoặc deadline. Đây là bằng chứng transaction/concurrency trên MySQL thật, không chứng minh durability khi mất điện/host.
- Không triển khai frontend, seed, telemetry hoặc API ngoài phạm vi; tests booking dùng fixtures độc lập, không dùng demo seed.
- Approval của reviewer và required CI trên head PR mới là gate riêng trước merge; audit bằng AI và local tests không thay thế human approval.
