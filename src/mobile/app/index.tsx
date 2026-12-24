import { ScreenFrame } from '../components/screen-frame';
import { StatusCard } from '../components/status-card';

export default function FoundationScreen() {
  return (
    <ScreenFrame>
      <StatusCard
        title="Ứng dụng tư vấn sinh viên"
        description="Nền tảng Android và iOS đang được khởi tạo. Đăng nhập và kết nối API sẽ xuất hiện sau khi hoàn tất kiểm chứng phiên trên thiết bị thật."
      />
    </ScreenFrame>
  );
}
