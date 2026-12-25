const messages: Record<string, string> = {
  CURRENT_PASSWORD_INVALID: 'Mật khẩu hiện tại chưa đúng.',
  ROOM_IN_USE: 'Phòng đang có lịch hoặc đề xuất đổi lịch. Hãy chuyển các lịch này trước.',
  ROOM_DUPLICATE: 'Tên phòng đã tồn tại. Hãy chọn tên khác.',
  ROOM_CHANGED: 'Danh sách phòng đã thay đổi. Hãy tải lại rồi thử lại.',
  ROOM_OCCUPIED: 'Phòng đã có lịch trùng giờ. Vui lòng chọn phòng khác hoặc đổi giờ hẹn.',
  APPOINTMENT_LOCATION_CONFLICT: 'Lịch hoặc phòng đã thay đổi. Hãy tải lại trước khi cập nhật.',
  APPOINTMENT_ALREADY_STARTED: 'Chỉ có thể cập nhật phòng trước giờ bắt đầu lịch hẹn.',
  STALE_VERSION: 'Đề nghị đã thay đổi. Tải lại và xem xét quyết định mới.',
  INVALID_STATE: 'Trạng thái đề nghị đã thay đổi. Vui lòng tải lại.',
  OTHER_INTAKE_REQUIRED: 'Vui lòng gửi đề nghị hỗ trợ để được phân loại.',
  RATE_LIMITED: 'Bạn thao tác quá nhanh. Vui lòng thử lại sau.',
  STUDENT_ROUTING_PROFILE_REQUIRED:
    'Hồ sơ khoa/ngành chưa đầy đủ hoặc đã ngừng hoạt động. Vui lòng liên hệ quản trị viên để cập nhật.',
  STAFF_NOT_ELIGIBLE:
    'Phân công tư vấn đã thay đổi. Hãy chọn lại người phù hợp với khoa, chuyên môn và nhu cầu của bạn. Lịch hiện có vẫn được giữ.',
  ROUTING_VERSION_CONFLICT:
    'Phân công đã thay đổi ở phiên khác. Hãy tải bản hiện tại và kiểm tra trước khi lưu.',
  ROUTING_ASSIGNMENT_INVALID:
    'Hãy chọn đúng khoa, ngành/chuyên môn, nhu cầu đang hoạt động và vai trò tài khoản.',
  ROUTING_ID_IMMUTABLE:
    'Mã ổn định và khoa của ngành không được thay đổi. Hãy ngừng hoạt động mục cũ nếu cần.',
  ROUTING_CODE_CONFLICT: 'Mã khoa hoặc ngành đã tồn tại. Hãy tải lại danh mục.',

  PURPOSE_NOT_FOUND: 'Không tìm thấy nhu cầu tư vấn. Hãy tải lại danh mục.',
  PURPOSE_CODE_CONFLICT: 'Mã nhu cầu đã được sử dụng với thông tin khác. Hãy kiểm tra danh mục.',
  PURPOSE_VERSION_CONFLICT:
    'Nhu cầu đã thay đổi. Hãy tải bản hiện tại và xem xét trước khi lưu lại.',
  BOOKING_CONFIGURATION_VERSION_CONFLICT:
    'Cấu hình đã thay đổi. Hãy tải bản hiện tại và xem xét trước khi lưu lại.',
  EMAIL_ALREADY_EXISTS: 'Email đã được sử dụng bởi một tài khoản khác.',
  ACCOUNT_VERSION_CONFLICT:
    'Tài khoản đã được cập nhật ở phiên khác. Hãy tải lại và xem xét trước khi lưu lại.',
  LAST_ACTIVE_ADMIN: 'Phải còn ít nhất một tài khoản ADMIN đang hoạt động.',
  LAST_ACTIVE_STAFF: 'Phải còn ít nhất một tài khoản STAFF đang hoạt động.',
  STAFF_HAS_OCCUPYING_APPOINTMENTS:
    'Không thể ngừng hoạt động STAFF còn lịch UPCOMING hoặc CHANGE_PENDING.',
  ROLE_CHANGE_REFERENCED:
    'Không thể đổi vai trò vì tài khoản đã có dữ liệu tham chiếu hoặc lịch sử.',
  STUDENT_PROFILE_ROLE_REQUIRED: 'Thông tin sinh viên chỉ áp dụng cho vai trò STUDENT.',
  ACCOUNT_NOT_FOUND: 'Không tìm thấy tài khoản. Hãy tải lại danh sách.',
  INVALID_CREDENTIALS: 'Email hoặc mật khẩu chưa đúng.',
  LOGIN_THROTTLED: 'Bạn đã thử đăng nhập nhiều lần. Vui lòng chờ rồi thử lại.',
  INVALID_SESSION: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.',
  FORBIDDEN_ROLE: 'Tài khoản này không có quyền truy cập khu vực này.',
  INVALID_CSRF: 'Phiên bảo vệ yêu cầu đã thay đổi. Vui lòng thử lại thao tác.',
  INVALID_ORIGIN: 'Không thể xác minh nguồn yêu cầu. Vui lòng kiểm tra địa chỉ cổng tư vấn.',
  NOT_FOUND: 'Không tìm thấy dữ liệu hoặc bạn không có quyền truy cập.',
  BOOKING_CONFLICT: 'Giờ hẹn không còn khả dụng. Vui lòng chọn lại giờ.',
  BOOKING_QUOTA_EXCEEDED:
    'Bạn đã đạt giới hạn lịch đang giữ chỗ theo cấu hình hiện tại. Hãy kiểm tra các lịch đã đặt.',
  IDEMPOTENCY_CONFLICT:
    'Mã yêu cầu đã gắn với nội dung khác. Hãy kiểm tra lịch sử trước khi đặt thêm.',
  CANCELLATION_DEADLINE_PASSED: 'Đã quá thời hạn hủy lịch hẹn này.',
  APPOINTMENT_NOT_ENDED: 'Chỉ có thể ghi kết quả sau khi buổi hẹn kết thúc.',
  APPOINTMENT_STATE_CONFLICT:
    'Trạng thái lịch hẹn đã thay đổi. Hãy tải lại chi tiết trước khi thao tác.',
  PROPOSAL_PRECONDITION_FAILED:
    'Đề xuất đã thay đổi ở phiên khác. Hãy xem dữ liệu mới nhất rồi xác nhận một đề xuất mới.',
  PROPOSAL_STATE_CONFLICT:
    'Đề xuất này đã được xử lý hoặc thay thế. Hãy kiểm tra lịch sử mới nhất.',
  PROPOSAL_EXPIRED: 'Đã quá hạn phản hồi đề xuất. Hệ thống đang cập nhật trạng thái lịch hẹn.',
  PROPOSAL_NO_CHANGE: 'Đề xuất cần thay đổi thời gian hoặc địa điểm của lịch gốc.',
  STAFF_UNAVAILABLE:
    'Người tư vấn không còn trống ở thời gian đề xuất. Lịch gốc vẫn được giữ theo trạng thái hiện tại.',
  STUDENT_UNAVAILABLE:
    'Sinh viên có lịch trùng với thời gian đề xuất. Hãy kiểm tra lại lịch hiện tại.',
  BOOKING_DATE_INVALID: 'Thời gian đề xuất không phù hợp với quy định hiện tại của dịch vụ.',
  UNAVAILABILITY_CONFLICT:
    'Khoảng thời gian này đang có lịch hẹn. Hãy chọn khoảng khác hoặc xử lý lịch trước.',
  VALIDATION_ERROR:
    'Thông tin chưa hợp lệ hoặc cửa sổ ngày đặt đã thay đổi. Vui lòng kiểm tra lại lựa chọn.',
  ACCOUNT_CHANGED: 'Tài khoản đã thay đổi. Hãy tải lại trang trước khi thao tác.',
  TIMEOUT: 'Yêu cầu quá thời gian chờ. Vui lòng kiểm tra kết quả rồi thử lại.',
  NETWORK_ERROR: 'Mất kết nối đến dịch vụ. Vui lòng kiểm tra kết nối.',
  SERVICE_UNAVAILABLE: 'Dịch vụ tạm thời chưa sẵn sàng. Vui lòng thử lại sau.',
};

export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly status = 0,
    readonly requestId?: string,
    readonly retryAfter?: string,
  ) {
    super(messages[code] ?? 'Không thể hoàn thành yêu cầu. Vui lòng thử lại sau.');
    this.name = 'ApiError';
  }

  get unknownOutcome() {
    return this.status === 0 || this.status >= 500;
  }
}

/** A complete booking POST response rejected the request after replay lookup. */
export class BookingRejection extends ApiError {}

export function errorMessage(error: unknown) {
  if (!(error instanceof ApiError)) return 'Không thể hoàn thành yêu cầu. Vui lòng thử lại.';
  return `${error.message}${error.retryAfter ? ` Thử lại sau: ${error.retryAfter}.` : ''}${error.requestId ? ` Mã hỗ trợ: ${error.requestId}.` : ''}`;
}
