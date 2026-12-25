import { useCallback, useMemo } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { PrimaryButton } from '../../../components/primary-button';
import { ScreenFrame } from '../../../components/screen-frame';
import { StaffNavigation } from '../../../components/staff-navigation';
import { StatusCard } from '../../../components/status-card';
import { SessionGuard } from '../../../components/session-guard';
import { useMobileSession } from '../../../lib/session/session-provider';
import { staffSupportRequestSummary } from '../../../lib/api/staff';
import { staffIdentity, staffOwnerKey } from '../../../lib/staff/session';
import { useStaffResource } from '../../../lib/staff/use-staff-resource';
import { userMessageFor } from '../../../lib/api/errors';

function SupportRequestSummary({ requestId }: { requestId: string }) {
  const { api, session } = useMobileSession();
  const router = useRouter();
  const user = session.status === 'authenticated' ? session.user : null;
  const identity = useMemo(() => (user ? staffIdentity(user) : null), [user]);
  const owner = user ? staffOwnerKey(user) : '';
  const load = useCallback(
    (signal: AbortSignal) =>
      identity
        ? staffSupportRequestSummary(api, identity, requestId, { signal })
        : Promise.reject(new Error('no session')),
    [api, identity, requestId],
  );
  const resource = useStaffResource(owner, load);

  if (!user) return null;
  return (
    <ScreenFrame>
      <ScrollView contentContainerStyle={{ gap: 16, paddingBottom: 24 }}>
        <StatusCard
          title="Tóm tắt yêu cầu hỗ trợ"
          description="Chỉ hiển thị thông tin tối thiểu mà API xác nhận cho giảng viên đang được phân công."
        />
        <StaffNavigation current="appointments" />
        {resource.state.status === 'loading' ? (
          <StatusCard
            title="Đang kiểm tra quyền truy cập"
            description="Thông tin yêu cầu chỉ xuất hiện nếu phân công hiện tại còn hợp lệ."
          />
        ) : resource.state.status === 'error' ? (
          <View style={{ gap: 8 }}>
            <StatusCard
              title="Không thể mở yêu cầu hỗ trợ"
              description={userMessageFor(resource.state.error)}
            />
            <PrimaryButton label="Kiểm tra lại" onPress={resource.reload} />
          </View>
        ) : (
          <View
            style={{
              borderColor: '#d0d5dd',
              borderWidth: 1,
              borderRadius: 12,
              gap: 8,
              padding: 16,
            }}
          >
            <Text accessibilityRole="header" style={{ fontWeight: '700' }}>
              Mã yêu cầu
            </Text>
            <Text>{resource.state.data.id}</Text>
            <Text accessibilityRole="header" style={{ fontWeight: '700' }}>
              Trạng thái
            </Text>
            <Text>
              {resource.state.data.state === 'CLASSIFIED' ? 'Đã phân loại' : 'Đã đặt lịch'}
            </Text>
            <Text accessibilityRole="header" style={{ fontWeight: '700' }}>
              Nhu cầu tư vấn
            </Text>
            <Text>Mã nhu cầu: {resource.state.data.purposeId}</Text>
          </View>
        )}
        <Text>
          Phần này không tải mô tả ban đầu, thông tin liên hệ hoặc lịch sử xử lý của yêu cầu.
        </Text>
        <PrimaryButton label="Quay lại lịch tư vấn" onPress={() => router.back()} />
      </ScrollView>
    </ScreenFrame>
  );
}

export default function StaffSupportRequestRoute() {
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const requestId = Array.isArray(params.id) ? params.id[0] : params.id;
  return (
    <SessionGuard requiredRole="STAFF">
      {requestId ? (
        <SupportRequestSummary requestId={requestId} />
      ) : (
        <ScreenFrame>
          <StatusCard
            title="Yêu cầu không xác định"
            description="Quay lại lịch để chọn yêu cầu được phân công."
          />
        </ScreenFrame>
      )}
    </SessionGuard>
  );
}
