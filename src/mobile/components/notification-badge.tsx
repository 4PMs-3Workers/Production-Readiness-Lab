import { Text, View } from 'react-native';
import type { NotificationBadge } from '../lib/session/session-provider';

export function NotificationBadgePill({
  badge,
  compact = false,
}: {
  badge?: NotificationBadge;
  compact?: boolean;
}) {
  if (!badge || badge.status !== 'ready' || badge.count <= 0) return null;
  const label = badge.count > 99 ? '99+' : String(badge.count);
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={`${badge.count} thông báo chưa đọc`}
      style={{
        minWidth: compact ? 22 : 28,
        minHeight: compact ? 22 : 28,
        paddingHorizontal: compact ? 5 : 7,
        borderRadius: compact ? 11 : 14,
        backgroundColor: '#b42318',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text style={{ color: 'white', fontWeight: '700', fontSize: compact ? 11 : 14 }}>
        {label}
      </Text>
    </View>
  );
}

export function NotificationBadgeStatus({ badge }: { badge?: NotificationBadge }) {
  if (!badge) return null;
  if (badge.status === 'loading') {
    return <Text accessibilityRole="text">Đang tải số thông báo chưa đọc.</Text>;
  }
  if (badge.status === 'error') {
    return (
      <Text accessibilityRole="alert">
        Không thể tải số thông báo chưa đọc. Hộp thư vẫn mở được.
      </Text>
    );
  }
  return null;
}
