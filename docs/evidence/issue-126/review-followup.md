# DEMO-04: sửa theo review và tích hợp inbox hiện tại

Đối chiếu [comment review](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/156#issuecomment-7646791978)
ngày 12/12/2026. Nhánh đã tích hợp `develop 05b7c6fe8ae343d282dd82c19922980df1f193f2`,
bao gồm chuông thông báo của #153. Bản ghi này bổ sung cho bằng chứng ban đầu ở
`9cb5c60`; không thay các kết quả lịch sử bằng kết quả của source mới.

## Các điểm đã sửa

| Yêu cầu                | Thay đổi và điều kiện được kiểm tra                                                                                                                                                                                                                                           |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F2 mô tả đúng quota    | [F2](../../tasks/demo-walkthrough/staff.md#f2--chấp-nhận-trước-hạn) bỏ kiểm tra quota đặt mới khỏi acceptance. Accept cập nhật cùng lịch đang tính quota; đầy quota tự nó không làm accept thất bại. Không đổi business policy.                                               |
| Replay không ghi thêm  | Harness lưu counts sau booking; sau replay cùng key/payload phải giữ nguyên cả appointment, audit và notification, ngoài việc trả cùng receipt.                                                                                                                               |
| R5 có booking thật     | Sau reset ngoại tuyến và login mới, harness gọi availability lại, book một lịch, reload đúng ID ở STUDENT/STAFF, kiểm tra inbox hai bên và persisted bundle. Replay giữ nguyên counts; booking có đúng một audit `APPOINTMENT_CREATED` và hai notices cho hai người tham gia. |
| Tích hợp develop/inbox | Nhánh đã merge source hiện tại; S5 và checklist ghi chuông header làm mới tổng chưa đọc khi read/điều hướng, kiểm tra đổi owner và trạng thái tải/lỗi. Không suy tổng từ trang inbox.                                                                                         |

## Đã quan sát tại lab tác giả

- Fresh replay của [harness](../../../tests/backend/integration/test_demo_walkthrough.py):
  **1 passed**, không skip, trên MySQL 8.4.11 và FastAPI/ASGI thật. Không override
  authentication/authorization. API/client pool đã dừng trước guarded reset.
- Nhóm walkthrough/reset/ADMIN/worker/HTTP contracts chạy trên cùng integration;
  count, errors và skips thực nằm trong [review-verification.json](review-verification.json).
- Bốn file component test của chuông/inbox/identity/read-navigation: **50 passed**.
  Đây là component proof, không phải một người khác đã thực hiện UI/operator guide.
- Black/Ruff của harness pass; Pyright phân tích 566 file, không lỗi/cảnh báo.

Lệnh nhóm MySQL, sau khi chuẩn bị venv và server test riêng như
[I3](../../tasks/demo-walkthrough/independent-checklist.md#i3--lệnh-kiểm-chứng-tự-động-dùng-lại):

```sh
python -m pytest tests/backend/integration/test_demo_walkthrough.py \
  tests/backend/integration/test_demo_reset_smoke.py \
  tests/backend/integration/test_demo_reset_cli.py \
  tests/backend/integration/test_demo_reset_apply.py \
  tests/backend/integration/test_staff_appointment_api.py \
  tests/backend/integration/worker/test_processing.py \
  tests/backend/integration/test_admin_policy_races.py \
  tests/backend/integration/test_demo_reset_replay_policy.py \
  --require-mysql -q

npm exec --yes --package=npm@12.2.0 -- npm --workspace src/frontend run test -- \
  tests/frontend/components/notification-bell.test.tsx \
  tests/frontend/components/notification-inbox.test.tsx \
  tests/frontend/components/notification-inbox-identity.test.tsx \
  tests/frontend/components/notification-read-navigation.test.tsx
```

Các suite chồng nhau; không cộng các count thành tổng test duy nhất. JSON nhận
diện Git blob của đúng harness và app tree đã chạy; raw logs, credential, owner,
plan và auth response không được đưa vào evidence công khai. CI của HEAD cuối
phải được đối chiếu ở PR; kết quả của `f67c8fa` không thay thế integration mới.

## Chờ chạy độc lập — giữ Draft

Người review sẽ chạy guide trên target fresh được phép, sau khi checks của
integration đạt, và điền I1/I2 với command, actual, corrections và evidence thật.
Các ô `NOT_RUN` vẫn giữ nguyên. CI, MySQL/ASGI, component test hay việc đọc source
không thay thế lần thực hiện UI/operator/worker/offline-reset/post-reset-booking đó.
Expiry và complete/no-show dùng controlled clock chỉ được ghi `AUTOMATED_LAB`
theo checklist. Chưa có peer execution hoặc chấp thuận merge được ghi nhận.
