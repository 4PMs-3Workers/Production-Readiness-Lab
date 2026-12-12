# Reset có kiểm chứng, phục hồi và kết thúc buổi demo

Quy tắc đầy đủ thuộc [DEMO-03](../demo-reset.md); trang này là checklist thao tác
cho [walkthrough core](README.md), không thêm một cơ chế xóa dữ liệu khác.

## R1 — Dừng, drain và giữ một phiên để kiểm tra revocation

1. Đối chiếu owner proof ready, server UUID, host/port, UUID database, component
   core/core-v1 và source/config/scenario identity của chính lần provision.
   Thiếu proof, proof dở chừng hoặc database cũ không được enroll bằng reset.
2. Nếu kiểm tra session revocation, ngay trước maintenance dùng một context STUDENT
   đang đăng nhập, đọc `/api/v1/auth/me` trả 200. Giữ cookie trong **context riêng
   đó**, không export vào file/issue. Không logout, xóa cookie hay đổi COOKIE_SECRET/
   CSRF_SECRET trong phép kiểm tra; phiên không được đã hết TTL trước reset.
3. Đóng ingress và dừng frontend; chặn browser tự polling. Dừng **tất cả** API và
   worker của target, drain transaction, chờ process thoát. Dừng supervisor,
   scheduled jobs, replicas và auto-restart. Chỉ dừng UI hoặc logout không đủ.
4. Giữ MySQL chạy, đóng mọi console/pool đang chọn target. Một terminal operator
   duy nhất làm preview/apply; process không được reconnect trong cửa sổ này.

Đường native ở startup dùng Ctrl+C/SIGTERM trên đúng ba terminal và kiểm tra chúng
đã thoát; không dùng lệnh kill theo tên để dừng ứng dụng khác. Với deployment
Compose, dùng **đúng project, env-file và overlay đã start**, stop các service
`gateway frontend api worker`, kiểm tra `compose ps`; không chạy `down -v` và
không dùng project `prl-demo` mặc định cho UUID target này.

## R2 — Preview không thay dữ liệu

Nạp lại cấu hình operator riêng tư cho đúng target, giữ role credentials nhất quán.
Chọn tên plan mới ngoài repository, không ghi đè plan/owner cũ:

```sh
DEMO_PLAN_FILE="$DEMO_PRIVATE_DIR/plan-$(python -c 'import uuid; print(uuid.uuid4().hex)').json"
python tools/scripts/reset_demo.py preview \
  --database "$DEMO_DATABASE" --ownership-file "$DEMO_OWNER_FILE" \
  --plan-file "$DEMO_PLAN_FILE"
```

Exit 0, `data_changed=false` không phải apply thành công. Operator đọc output/plan
riêng tư: đúng target/server/schema, owner, components, anchor, quota, manifest,
configuration/state commitments và phạm vi delete/restore/preserve. Ghi checklist
đã đối chiếu; không paste toàn bộ plan, confirmation, credential hay URL database.

Preview không mutate database. Phiên bản chưa commit hết hạn sau năm phút hoặc tại
business midnight, mốc nào tới trước; mọi sửa row/config/credential/routing làm plan
cũ không còn hợp lệ. Đọc-only preview vẫn cần quyền metadata toàn server theo
DEMO-03 để phát hiện incoming foreign key, trigger/routine/event; không hạ guard.

## R3 — Chỉ apply sau review đúng target/phạm vi

Chép **đầy đủ, chính xác** `required_confirmation` của preview đã review vào biến
shell riêng `DEMO_RESET_CONFIRMATION`. Không tự dựng nó từ tên database, không
pipe preview thẳng sang apply, không tự động xác nhận thay operator.

```sh
python tools/scripts/reset_demo.py apply \
  --database "$DEMO_DATABASE" --ownership-file "$DEMO_OWNER_FILE" \
  --plan-file "$DEMO_PLAN_FILE" --confirm "$DEMO_RESET_CONFIRMATION" \
  --maintenance API_AND_WORKER_STOPPED_AND_DRAINED
```

Kỳ vọng exit 0, receipt reset đúng generation/plan/target. Một transaction thu hồi
session, khôi phục 42 account theo manifest và dựng lại core appointments/proposals/
notices/audits; giữ owner marker và cấu hình hiện tại. Không dùng `seed_demo.py` như
reset, không DROP/TRUNCATE hay vô hiệu FK để “dọn nhanh”.

Reset **giữ** purpose attributes, weekly windows, timezone/step/horizon, quota và
normalized routing/revision. Nhánh S0 vẫn còn sau reset. Do đó “baseline” nghĩa là
core dựng lại theo **cấu hình đã review hiện tại**, không cam kết Q=3 hay xóa các
phân công. Nếu muốn cấu hình gốc, sửa qua ADMIN lúc runtime còn hoạt động, sau đó
dừng/drain và lập preview mới. Preview phải từ chối cấu hình không đủ sức chứa
fixture; không clamp quota hoặc tự kích hoạt purpose.

## R4 — Mất response, lỗi giữa chừng và replay

| Quan sát                                                 | Hành động đúng khi vẫn maintenance                                                                                                      |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Sai owner/target/schema, có dữ liệu hoặc component lạ    | Dừng trước mutation; giữ chứng cứ, điều tra, hoặc provision target mới. Không sửa owner marker/xóa dữ liệu lạ để ép qua.                |
| Lỗi đã xác nhận trước COMMIT, snapshot không đổi         | Retry cùng plan/credential/confirmation nếu còn fresh; nếu đã đổi/hết hạn, đối chiếu rollback rồi lập preview mới.                      |
| Timeout/mất kết nối/mất response COMMIT                  | Không đoán rollback. Giữ **cùng** plan và cấu hình; khi server có lại, retry đúng plan để durable receipt phân giải đã commit hay chưa. |
| Plan đó đã commit                                        | `replayed=true`, không DML; giữ các booking/session hợp lệ được tạo sau reset. Replay không phải một lần reset mới.                     |
| Plan bị supersede hoặc uncommitted plan đã stale/hết hạn | Không sửa digest/anchor. Đọc kết quả mới nhất và review preview mới khi đúng điều kiện.                                                 |

Không retry một reset không rõ kết quả bằng **plan mới** trước khi phân giải plan
cũ: có thể xóa hoạt động hợp lệ đã xảy ra sau commit. Không reopen ingress nếu
không đọc được target/receipt. Cơ chế này không phải backup/restore; nếu cần phục
hồi từ backup, dùng platform được review và quy tắc target của nó.

## R5 — Smoke sau reset, rồi mới mở lại

1. Khi còn offline, đối chiếu receipt/generation, schema/config/component hashes,
   Q và số lượng theo plan. Đường core không đổi acceptance/non-core association
   có thể replay initializer cùng business date để kiểm chứng receipt; nếu bị
   từ chối do thay đổi hợp lệ đã biết, ghi nguyên nhân, không sửa receipt.
2. Start đúng API/worker/runtime secret cũ trên đúng UUID target, ingress vẫn hạn
   chế; làm readiness/worker progress như [startup](startup.md).
3. Context cookie cũ R1 đọc `/api/v1/auth/me`: phải 401. Đăng nhập mới đủ ADMIN,
   STAFF, STUDENT bằng credentials được cấp riêng, không dùng cache UI làm proof.
4. Đọc lại hồ sơ Nhiên, Q, lịch sử Linh và quota-sized count của Minh. Nếu S0 chưa
   được cấu hình thì ADMIN chuẩn bị trước booking; không tắt policy BIZ-03.
5. Nhiên chọn availability mới thật, book một lịch, reload cùng ID, kiểm tra
   STAFF được giao và inbox. Lab kiểm tra replay có cùng key/payload, một audit
   và hai notices, không thêm lịch thứ hai. Smoke này làm target **không còn pristine**.
6. Chỉ mở lại ingress khi smoke đạt; nếu muốn demo S1 “lịch rỗng”, cần một reset
   mới có preview/confirmation riêng sau khi lại dừng toàn bộ services.

## Cleanup và minh chứng vận hành

Kết thúc: đóng browser context, stop/drain đúng frontend/API/worker, lưu checklist
đã lọc bí mật và giữ owner/plan/credentials ở nơi riêng cho tới khi operator quyết
định dispose target. Stop không có nghĩa database đã bị xóa. Bộ command hiện tại
không cung cấp lệnh drop target; infrastructure owner thu hồi **đúng resource đã
được cấp phép** theo lifecycle riêng, không dùng lệnh all-server/prune hay wildcard
từ hướng dẫn này. Không bỏ owner proof trong lúc target vẫn cần reset/phục hồi.

#53 là load lab đã có, với schema/ownership/cleanup riêng; #54 là diễn tập do Hải
phụ trách. Không trỏ chúng vào UUID core demo để lấy thêm bằng chứng, không tự
claim uptime/SLO/RTO từ lần login/reset này. Dùng lại các [hướng dẫn load](../reproducible-booking-load.md),
[observability](../observability-runbook.md) và [release recovery](../serialized-release-rollback.md).

## Phụ lục BIZ, không chặn walkthrough core

**BIZ-03 đã có:** muốn minh họa hai khoa trên target **mới riêng**, provision với
`--with-routing` theo [routing lab](../demo-routing.md). Proof bind cả core và
routing/routing-v1; không thêm flag vào reset của target core cũ. Chọn SCI và CHEM
từ manifest để kiểm tra cùng khoa/đúng ngành/purpose, sai ngành và khác khoa bị
loại. Fixture thực tế có bảy khoa; không gọi nó là một fixture chỉ có hai khoa.
Thực hiện đúng nhánh booking/proposal được review, giữ snapshot khi thu hồi scope.

**BIZ-04 intake:** chỉ append khi có implementation/component đã review, ghi
schema/version/hash, classification và quyền/queue chính xác. Hiện không có
minh chứng intake ở guide này. Không seed trường/bảng giả, không coi support request
là giữ chỗ/quota, không đưa backlog F01–F15 thành điều kiện chạy core.
