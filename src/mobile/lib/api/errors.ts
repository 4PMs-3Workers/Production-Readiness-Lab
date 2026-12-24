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
  if (!(error instanceof MobileApiError)) {
    return 'Đã xảy ra lỗi. Vui lòng thử lại.';
  }

  const message = (() => {
    switch (error.code) {
      case 'INVALID_CREDENTIALS':
        return 'Email hoặc mật khẩu chưa đúng.';
      case 'INVALID_SESSION':
        return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
      case 'FORBIDDEN_ROLE':
        return 'Tài khoản không có quyền mở khu vực này.';
      case 'INVALID_CSRF':
      case 'INVALID_ORIGIN':
        return 'Yêu cầu bảo mật không hợp lệ. Hãy tải lại và thử lại.';
      case 'ACCOUNT_CHANGED':
        return 'Phiên hoặc tài khoản đã thay đổi. Hãy đăng nhập lại.';
      case 'INTENT_RECOVERY_REQUIRED':
        return 'Có thao tác trước đó chưa xác định kết quả. Hãy kiểm tra trạng thái với máy chủ trước khi tạo thao tác mới.';
      case 'INTENT_STORAGE_UNAVAILABLE':
        return error.outcome === 'unknown'
          ? 'Không thể xóa dấu vết khôi phục an toàn. Trạng thái thao tác vẫn cần được kiểm tra.'
          : 'Không thể lưu trạng thái khôi phục an toàn. Thao tác chưa được gửi.';
      case 'LOGIN_THROTTLED':
        return error.retryAfterSeconds
          ? `Bạn đã thử đăng nhập quá nhiều lần. Hãy chờ ${error.retryAfterSeconds} giây rồi thử lại.`
          : 'Bạn đã thử đăng nhập quá nhiều lần. Vui lòng chờ rồi thử lại.';
      case 'TIMEOUT':
        return error.outcome === 'unknown'
          ? 'Máy chủ chưa xác nhận thao tác. Kiểm tra trạng thái trước khi gửi lại.'
          : 'Máy chủ phản hồi chậm. Vui lòng thử lại.';
      case 'NETWORK_ERROR':
        return error.outcome === 'unknown'
          ? 'Chưa nhận được xác nhận từ máy chủ. Kiểm tra trạng thái trước khi gửi lại.'
          : 'Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.';
      case 'SERVICE_UNAVAILABLE':
      case 'INTERNAL_SERVER_ERROR':
        return error.outcome === 'unknown'
          ? 'Máy chủ chưa xác nhận thao tác. Kiểm tra trạng thái trước khi gửi lại.'
          : 'Dịch vụ đang tạm thời gián đoạn. Vui lòng thử lại sau.';
      case 'REQUEST_CANCELLED':
        return error.outcome === 'unknown'
          ? 'Yêu cầu đã dừng nhưng máy chủ có thể đã nhận. Kiểm tra trạng thái trước khi gửi lại.'
          : 'Yêu cầu đã được dừng.';
      default:
        return 'Không thể hoàn tất yêu cầu. Vui lòng thử lại.';
    }
  })();

  return error.requestId ? `${message} Mã yêu cầu: ${error.requestId}.` : message;
}
