import { useRouter, type Href } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useMobileSession } from '../lib/session/session-provider';
import { NotificationBadgePill, NotificationBadgeStatus } from './notification-badge';

const LINKS = [
  { key: 'appointments', label: 'Lịch', href: '/staff/appointments' },
  { key: 'preferences', label: 'Tiếp nhận', href: '/staff/preferences' },
  { key: 'unavailability', label: 'Thời gian bận', href: '/staff/unavailability' },
  { key: 'profile', label: 'Hồ sơ', href: '/staff/profile' },
  { key: 'notifications', label: 'Thông báo', href: '/notifications' },
] as const;

export function StaffNavigation({ current }: { current: string }) {
  const router = useRouter();
  const notificationBadge = useMobileSession()?.notificationBadge;
  return (
    <View style={{ gap: 6 }}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 8 }}
      >
        {LINKS.map((link) => {
          const selected = link.key === current;
          return (
            <Pressable
              key={link.key}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => router.push(link.href as Href)}
              style={{
                minHeight: 40,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                justifyContent: 'center',
                borderRadius: 20,
                paddingHorizontal: 14,
                backgroundColor: selected ? '#175cd3' : '#eef2f6',
              }}
            >
              <Text style={{ color: selected ? '#ffffff' : '#101828', fontWeight: '600' }}>
                {link.label}
              </Text>
              {link.key === 'notifications' ? (
                <NotificationBadgePill badge={notificationBadge} compact />
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>
      <NotificationBadgeStatus badge={notificationBadge} />
    </View>
  );
}

export function StaffSection({ children }: { children: ReactNode }) {
  return <View style={{ gap: 16 }}>{children}</View>;
}
