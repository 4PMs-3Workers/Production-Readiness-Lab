export type OperationOutcome = 'not-dispatched' | 'rejected' | 'applied' | 'unknown';

export class MobileApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number | undefined,
    readonly requestId: string | undefined,
    readonly retryAfterSeconds: number | undefined,
    readonly outcome: OperationOutcome,
  ) {
    super(code);
    this.name = 'MobileApiError';
  }
}

export function userMessageFor(error: unknown): string {
  if (error instanceof Error && error.name === 'BusinessTimeInputError') {
    if (error.message === 'missing')
      return 'Giờ đã chọn không hợp lệ do thay đổi giờ theo mùa. Hãy chọn giờ khác.';
    if (error.message === 'ambiguous')
      return 'Giờ đã chọn bị trùng do thay đổi giờ theo mùa. Hãy chọn thời điểm khác.';
    return 'Ngày hoặc giờ chưa đúng định dạng. Hãy nhập lại.';
  }
  if (
    error instanceof Error &&
    error.message === 'Khoảng thời gian phải có giờ kết thúc sau giờ bắt đầu.'
  )
    return error.message;
  if (!(error instanceof MobileApiError)) {
    return 'Đã xảy ra lỗi. Vui lòng thử lại.';
  }

  const message = (() => {
    switch (error.code) {
      case 'CURRENT_PASSWORD_INVALID':
        return 'Mật khẩu hiện tại chưa đúng.';
      case 'INVALID_CREDENTIALS':
        return 'Email hoặc mật khẩu chưa đúng.';
      case 'INVALID_SESSION':
        return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
      case 'FORBIDDEN_ROLE':
        return 'Tài khoản không có quyền mở khu vực này.';
      case 'VALIDATION_ERROR':
        return 'Thông tin nhập chưa hợp lệ. Hãy kiểm tra ngày, giờ và nội dung rồi thử lại.';
      case 'INVALID_CSRF':
      case 'INVALID_ORIGIN':
        return 'Yêu cầu bảo mật không hợp lệ. Hãy tải lại và thử lại.';
      case 'ACCOUNT_CHANGED':
        return 'Phiên hoặc tài khoản đã thay đổi. Hãy đăng nhập lại.';
      case 'NOT_FOUND':
        return 'Không tìm thấy dữ liệu hoặc bạn không có quyền truy cập. Hãy tải lại danh sách.';
      case 'APPOINTMENT_STATE_CONFLICT':
        return 'Trạng thái lịch đã thay đổi. Hãy tải lại và kiểm tra trước khi thao tác tiếp.';
      case 'APPOINTMENT_LOCATION_CONFLICT':
        return 'Phòng hoặc đề xuất đổi lịch đã thay đổi. Hãy tải lại để kiểm tra.';
      case 'APPOINTMENT_ALREADY_STARTED':
        return 'Lịch đã bắt đầu nên không thể đổi phòng.';
      case 'APPOINTMENT_NOT_ENDED':
        return 'Chỉ có thể ghi kết quả sau khi lịch kết thúc. Hãy tải lại thời gian hiện tại.';
      case 'CANCELLATION_DEADLINE_PASSED':
        return 'Đã qua hạn hủy lịch. Hãy tải lại để kiểm tra trạng thái.';
      case 'PROPOSAL_PRECONDITION_FAILED':
        return 'Đề xuất đã thay đổi. Hãy tải lại lịch sử rồi kiểm tra lại.';
      case 'PROPOSAL_EXPIRED':
        return 'Đã hết hạn đề xuất đổi lịch. Hãy tải lại lịch sử trước khi tạo đề xuất khác.';
      case 'PROPOSAL_NO_CHANGE':
        return 'Thời gian đề xuất trùng với lịch hiện tại. Hãy chọn thời gian khác.';
      case 'STAFF_UNAVAILABLE':
        return 'Thời gian này không còn khả dụng cho bạn. Hãy tải lại và chọn thời gian khác.';
      case 'STUDENT_UNAVAILABLE':
        return 'Sinh viên đã có lịch hoặc bận trong thời gian này. Hãy chọn thời gian khác.';
      case 'UNAVAILABILITY_CONFLICT':
        return 'Khoảng thời gian trùng với lịch đã đặt. Hãy tải lại lịch rồi chọn khoảng khác.';
      case 'PURPOSE_INACTIVE':
        return 'Nhu cầu tư vấn đã ngừng hoạt động và không thể bật lại.';
      case 'INTENT_RECOVERY_REQUIRED':
        return 'Lần gửi trước chưa rõ kết quả. Hãy kiểm tra kết quả trước khi tạo yêu cầu mới.';
      case 'INTENT_STORAGE_UNAVAILABLE':
        return error.outcome === 'unknown'
          ? 'Chưa thể hoàn tất việc kiểm tra lần lưu trước. Hãy kiểm tra lại kết quả trước khi tiếp tục.'
          : 'Chưa thể chuẩn bị lưu thay đổi. Thao tác chưa được gửi.';
      case 'LOGIN_THROTTLED':
        return error.retryAfterSeconds
          ? `Bạn đã thử đăng nhập quá nhiều lần. Hãy chờ ${error.retryAfterSeconds} giây rồi thử lại.`
          : 'Bạn đã thử đăng nhập quá nhiều lần. Vui lòng chờ rồi thử lại.';
      case 'TIMEOUT':
        return error.outcome === 'unknown'
          ? 'Thao tác có thể đã được lưu. Hãy kiểm tra kết quả trước khi gửi lại.'
          : 'Kết nối đang chậm. Vui lòng thử lại.';
      case 'NETWORK_ERROR':
        return error.outcome === 'unknown'
          ? 'Chưa xác định được kết quả. Hãy kiểm tra trước khi gửi lại.'
          : 'Không thể kết nối. Hãy kiểm tra mạng rồi thử lại.';
      case 'SERVICE_UNAVAILABLE':
      case 'INTERNAL_SERVER_ERROR':
        return error.outcome === 'unknown'
          ? 'Thao tác có thể đã được lưu. Hãy kiểm tra kết quả trước khi gửi lại.'
          : 'Dịch vụ đang tạm thời gián đoạn. Vui lòng thử lại sau.';
      case 'REQUEST_CANCELLED':
        return error.outcome === 'unknown'
          ? 'Yêu cầu đã dừng nhưng thao tác có thể đã được lưu. Hãy kiểm tra kết quả trước khi gửi lại.'
          : 'Yêu cầu đã được dừng.';
      default:
        return 'Không thể hoàn tất yêu cầu. Vui lòng thử lại.';
    }
  })();

  return error.requestId ? `${message} Mã yêu cầu: ${error.requestId}.` : message;
}
