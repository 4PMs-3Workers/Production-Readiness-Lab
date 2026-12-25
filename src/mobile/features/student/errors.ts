export class Failure extends Error {
  constructor(
    readonly code: string,
    readonly status = 0,
    readonly requestId?: string,
  ) {
    super(code);
  }
}
const messages: Record<string, string> = {
  BOOKING_CONFLICT: 'Khung giờ không còn khả dụng. Hãy chọn lại.',
  BOOKING_DATE_INVALID: 'Ngày đã chọn không còn hợp lệ.',
  BOOKING_QUOTA_EXCEEDED:
    'Đã đạt giới hạn lịch đang hoạt động. Kiểm tra các lịch sắp tới và đang chờ thay đổi.',
  STAFF_NOT_ELIGIBLE: 'Người tư vấn không còn phù hợp. Hãy chọn lại nhu cầu và người tư vấn.',
  STUDENT_ROUTING_PROFILE_REQUIRED:
    'Liên hệ quản trị viên để cập nhật khoa và ngành trước khi đặt lịch.',
  OTHER_INTAKE_REQUIRED: 'Vui lòng gửi đề nghị hỗ trợ cho nhu cầu này.',
  NOT_FOUND: 'Không tìm thấy dữ liệu được phép xem.',
  VALIDATION_ERROR: 'Kiểm tra lại thông tin đã nhập.',
  SERVICE_UNAVAILABLE: 'Dịch vụ tạm thời gián đoạn. Vui lòng thử lại sau.',
  IDEMPOTENCY_CONFLICT:
    'Lần đặt lịch này không khớp với yêu cầu trước. Vui lòng liên hệ quản trị viên trước khi đặt lại.',
  STORAGE:
    'Chưa kiểm tra được kết quả lần đặt lịch trước. Vui lòng liên hệ quản trị viên trước khi đặt lại.',
  INVALID_SESSION: 'Phiên đã hết hạn. Vui lòng đăng nhập lại.',
  CANCELLATION_DEADLINE_PASSED: 'Đã qua hạn hủy lịch.',
  APPOINTMENT_STATE_CONFLICT: 'Trạng thái lịch đã thay đổi. Kiểm tra lại chi tiết.',
  PROPOSAL_STATE_CONFLICT: 'Đề nghị đã thay đổi. Kiểm tra lại lịch sử.',
  PROPOSAL_EXPIRED: 'Đề nghị đã hết hạn.',
  STAFF_UNAVAILABLE: 'Người tư vấn không còn trống vào giờ đề nghị. Hãy kiểm tra lại lịch.',
  STUDENT_UNAVAILABLE: 'Giờ đề nghị trùng với lịch của bạn.',
  CATALOG_STALE: 'Nhu cầu tư vấn đã thay đổi. Vui lòng chọn lại nhu cầu và cố vấn.',
  STALE: 'Dữ liệu đã thay đổi. Vui lòng chọn lại.',
  UNKNOWN:
    'Chưa xác định được kết quả đặt lịch. Hãy kiểm tra lịch đã đặt; nếu cần thử lại, giữ nguyên thông tin lần trước.',
};
export function message(e: unknown) {
  if (e instanceof Failure) {
    const hint =
      e.status === 429
        ? 'Quá nhiều yêu cầu. Vui lòng thử lại sau.'
        : e.status === 401
          ? messages.INVALID_SESSION
          : e.status === 403
            ? 'Không thể xác minh quyền truy cập. Vui lòng đăng nhập lại.'
            : Object.hasOwn(messages, e.code)
              ? messages[e.code]
              : undefined;
    if (hint)
      return (
        hint + (e.requestId && /^[a-zA-Z0-9_-]{1,64}$/.test(e.requestId) ? ' • ' + e.requestId : '')
      );
  }
  return 'Không thể xác minh dữ liệu. Vui lòng thử lại.';
}
