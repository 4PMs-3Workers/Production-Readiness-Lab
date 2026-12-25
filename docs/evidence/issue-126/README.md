# DEMO-04: bằng chứng tác giả và phần cần xác nhận độc lập

Nguồn ứng dụng dùng để kiểm chứng ban đầu là `develop 9cb5c60724266c9c6cf1a8f43c13b5e146ab6bfe`
(sau PR #154). Delivery này bổ sung hướng dẫn và regression, không đổi manifest 42
account, core-v1, schema hoặc hành vi production. [verification.json](verification.json)
ghi Git blob ứng dụng/manifest/harness, cấu hình/scenario identity và các kết quả đã lọc bí mật.

[Bổ sung sau review](review-followup.md) ghi bản sửa quota/replay/post-reset smoke
và kiểm chứng trên integration với `develop 05b7c6f`, bao gồm inbox/chuông thông báo.
Bản ghi ban đầu bên dưới và `verification.json` giữ đúng source/kết quả lịch sử.

## Đã quan sát tại lab tác giả — 12/12/2026

- Walkthrough mới qua real FastAPI/ASGI và MySQL 8.4.11 trên target UUID freshly
  provisioned: cả tám persona đăng nhập đúng role trước và sau reset; S0 dùng
  ADMIN API, không chèn routing SQL hay yêu cầu component routing-v1.
- Đã kiểm tra trạng thái Nhiên/Linh, profile chỉ đọc, owner khác, quota tại slot
  thực sự trống, booking/replay với persisted counts, propose/accept/decline/cancel,
  đọc inbox, hai ADMIN stale-write, reset ngoại tuyến, thu hồi cookie cũ và giữ
  quota/routing. Không có authentication/authorization override.
- Suite guide/reset CLI/recovery/worker/ADMIN/HTTP contract: **63 passed**, không skip.
- Suite MySQL persisted outcome với clock/fixture kiểm soát: **8 passed**, không skip;
  kiểm tra strict-after-end, terminal state và cạnh tranh hai kết quả.
- Lần replay cuối của harness mới: **1 passed**, không skip. Các suite chồng nhau,
  không cộng các số này thành số test duy nhất.
- Black, Ruff, Pyright: pass; Prettier và 110 local Markdown links của các trang
  walkthrough/các entrypoint ban đầu đều qua kiểm tra. Bằng chứng là lab tự động,
  không phải browser/deployment hay phép đo uptime/SLO/RTO.

Lệnh tái hiện chuẩn và prerequisite MySQL riêng tư nằm trong
[I3 của checklist](../../tasks/demo-walkthrough/independent-checklist.md#i3--lệnh-kiểm-chứng-tự-động-dùng-lại).
Các fixture chỉ cleanup UUID/schema tự tạo; không có shared/production reset.
Raw log, owner/plan và credential ở ngoài file tracked. Artifact không chứa password,
token, URL database hay dữ liệu sinh viên thật.

Kết quả local được ghi trước commit cuối. Harness blob và receipt identity trong
JSON nhận diện đúng runnable input; [checks của nhánh issue #126](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions?query=branch%3Afeature%2Fissue-126-demo-walkthrough)
sẽ gắn execution CI với HEAD cuối cùng. Một test lab pass không chứng minh toàn bộ
deployment đã được vận hành độc lập hoặc các nhánh chờ giờ thật vừa được thực hiện live.

## Chưa có xác nhận độc lập

Yêu cầu của [issue #126](https://github.com/4PMs-3Workers/Production-Readiness-Lab/issues/126):
“Have another member execute the guide from a fresh permitted demo target and record corrections/evidence.”

**PENDING:** chưa có người khác báo đã thực hiện. Không có một peer execution,
correction, screenshot hay phê duyệt được tự tạo thay. Cần người thực hiện thật
điền [checklist](../../tasks/demo-walkthrough/independent-checklist.md), ghi command,
expected/actual, target fresh đã kiểm tra riêng tư và các correction/rerun nếu có.
Đây là điều kiện trước khi coi đủ nghiệm thu độc lập và merge để đóng issue.

Không thay ownership của #53/#54, không tái mở #53, không claim thêm operational
acceptance hoặc triển khai backlog F01–F15/telemetry deferred từ issue này.
