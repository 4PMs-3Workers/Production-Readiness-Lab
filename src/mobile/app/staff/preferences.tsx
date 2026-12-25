import { useCallback, useMemo, useState } from 'react';
import { ScrollView, Switch, Text, View } from 'react-native';
import { PrimaryButton } from '../../components/primary-button';
import { ScreenFrame } from '../../components/screen-frame';
import { StaffNavigation } from '../../components/staff-navigation';
import { StatusCard } from '../../components/status-card';
import { SessionGuard } from '../../components/session-guard';
import { useMobileSession } from '../../lib/session/session-provider';
import { setStaffPurpose, staffPurposes } from '../../lib/api/staff';
import { staffIdentity, staffOwnerKey } from '../../lib/staff/session';
import { useStaffResource } from '../../lib/staff/use-staff-resource';
import { userMessageFor } from '../../lib/api/errors';

function StaffPreferences() {
  const { api, session } = useMobileSession();
  const user = session.status === 'authenticated' ? session.user : null;
  const identity = useMemo(() => (user ? staffIdentity(user) : null), [user]);
  const owner = user ? staffOwnerKey(user) : '';
  const [page, setPage] = useState(1);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>();
  const load = useCallback(
    (signal: AbortSignal) =>
      identity
        ? staffPurposes(api, identity, page, { signal })
        : Promise.reject(new Error('no session')),
    [api, identity, page],
  );
  const resource = useStaffResource(owner, load);

  if (!user) return null;
  return (
    <ScreenFrame>
      <ScrollView contentContainerStyle={{ gap: 16, paddingBottom: 24 }}>
        <StatusCard
          title="Nhu cầu tiếp nhận"
          description="Thay đổi ở đây chỉ ảnh hưởng các lượt đặt mới. Lịch đã có vẫn được giữ nguyên."
        />
        <StaffNavigation current="preferences" />
        <PrimaryButton label="Tải lại" onPress={resource.reload} />
        {resource.state.status === 'loading' ? (
          <StatusCard
            title="Đang tải nhu cầu"
            description="Đang đọc cấu hình tiếp nhận của phiên hiện tại."
          />
        ) : resource.state.status === 'error' ? (
          <View style={{ gap: 8 }}>
            <StatusCard
              title="Không tải được nhu cầu"
              description={userMessageFor(resource.state.error)}
            />
            <PrimaryButton label="Thử lại" onPress={resource.reload} />
          </View>
        ) : resource.state.data.items.length === 0 ? (
          <StatusCard
            title="Chưa có nhu cầu"
            description="Các nhu cầu được gán cho bạn sẽ hiển thị tại đây."
          />
        ) : (
          <>
            <Text>{resource.state.data.total} nhu cầu</Text>
            {resource.state.data.items.map((purpose) => (
              <View
                key={purpose.id}
                style={{
                  borderColor: '#d0d5dd',
                  borderWidth: 1,
                  borderRadius: 12,
                  gap: 8,
                  padding: 14,
                }}
              >
                <Text accessibilityRole="header" style={{ fontWeight: '700' }}>
                  {purpose.name}
                </Text>
                <Text>
                  Mã {purpose.code} · {purpose.durationMinutes} phút
                </Text>
                <Text>{purpose.isActive ? 'Đang hoạt động' : 'Đã ngừng hoạt động'}</Text>
                {purpose.requiresFreeText ? <Text>Sinh viên cần nhập nội dung tư vấn.</Text> : null}
                <View
                  style={{
                    alignItems: 'center',
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                  }}
                >
                  <Text>Đang tiếp nhận</Text>
                  <Switch
                    accessibilityLabel={`Tiếp nhận ${purpose.name}`}
                    value={purpose.isAccepting}
                    disabled={
                      pendingId === purpose.id || (!purpose.isActive && !purpose.isAccepting)
                    }
                    onValueChange={(nextValue) => {
                      if (!identity) return;
                      setPendingId(purpose.id);
                      setActionError(undefined);
                      void setStaffPurpose(api, identity, purpose.id, nextValue)
                        .then(
                          () => resource.reload(),
                          (error: unknown) => {
                            setActionError(error);
                            resource.reload();
                          },
                        )
                        .finally(() => setPendingId(null));
                    }}
                  />
                </View>
                {!purpose.isActive ? (
                  <Text>Nhu cầu đã ngừng hoạt động chỉ có thể tắt nếu trước đó đang bật.</Text>
                ) : null}
              </View>
            ))}
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <PrimaryButton
                label="Trang trước"
                disabled={page <= 1}
                onPress={() => setPage((value) => value - 1)}
              />
              <PrimaryButton
                label="Trang sau"
                disabled={page * resource.state.data.pageSize >= resource.state.data.total}
                onPress={() => setPage((value) => value + 1)}
              />
            </View>
          </>
        )}
        {actionError ? <Text accessibilityRole="alert">{userMessageFor(actionError)}</Text> : null}
      </ScrollView>
    </ScreenFrame>
  );
}

export default function StaffPreferencesRoute() {
  const { session } = useMobileSession();
  const owner = session.status === 'authenticated' ? staffOwnerKey(session.user) : '';
  return (
    <SessionGuard requiredRole="STAFF">
      <StaffPreferences key={owner} />
    </SessionGuard>
  );
}
