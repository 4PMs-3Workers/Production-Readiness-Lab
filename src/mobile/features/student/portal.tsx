import husLogo from '../../assets/hus-logo.png';
import Feather from '@expo/vector-icons/Feather';
import { useCallback, type PropsWithChildren } from 'react';
import { Image, Pressable, ScrollView, Text, View, StyleSheet, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { businessDay, room } from './calendar';
import {
  NotificationBadgePill,
  NotificationBadgeStatus,
} from '../../components/notification-badge';
import { useRead, type Host, type Route, Loading, ErrorBox } from './shared';

const blue = '#185b8c',
  ink = '#152d43',
  muted = '#526578',
  line = '#dbe4ec';
const tabs = [
  ['home', 'home', 'Trang chủ'],
  ['booking', 'calendar', 'Đặt lịch'],
  ['appointments', 'clock', 'Lịch đã đặt'],
  ['profile', 'user', 'Hồ sơ'],
] as const;
const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  heading: { fontSize: 19, fontWeight: '700', color: ink, letterSpacing: -0.35 },
  sub: { fontSize: 14, lineHeight: 21, color: muted },
  card: {
    backgroundColor: 'white',
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: line,
    gap: 14,
  },
  link: { color: blue, fontSize: 14, fontWeight: '600' },
  icon: {
    height: 44,
    width: 44,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#eaf3fb',
    borderRadius: 12,
  },
});
export function Portal({ host, route, children }: PropsWithChildren<{ host: Host; route: Route }>) {
  const current = route.name === 'detail' ? 'appointments' : route.name;
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: 'white' }}>
      <View
        style={[
          styles.row,
          {
            paddingHorizontal: 18,
            paddingVertical: 9,
            borderTopWidth: 3,
            borderTopColor: blue,
            borderBottomWidth: 1,
            borderBottomColor: line,
          },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Cổng sinh viên HUS"
          onPress={() => host.navigate({ name: 'home' })}
          style={{ flex: 1, minHeight: 44, justifyContent: 'center' }}
        >
          <Image
            source={husLogo}
            resizeMode="contain"
            style={{ width: '100%', maxWidth: 262, aspectRatio: 661 / 99 }}
          />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Thông báo"
          disabled={!host.inbox}
          onPress={host.inbox}
          style={[styles.icon, { position: 'relative' }]}
        >
          <Feather name="bell" color={blue} size={21} />
          {host.notificationBadge?.status === 'ready' && host.notificationBadge.count > 0 ? (
            <View style={{ position: 'absolute', top: -4, right: -4 }}>
              <NotificationBadgePill badge={host.notificationBadge} compact />
            </View>
          ) : null}
        </Pressable>
      </View>
      {host.notificationBadge?.status === 'loading' ||
      host.notificationBadge?.status === 'error' ? (
        <View
          style={{
            paddingHorizontal: 18,
            paddingVertical: 6,
            backgroundColor: '#f8fafc',
            borderBottomWidth: 1,
            borderBottomColor: line,
          }}
        >
          <NotificationBadgeStatus badge={host.notificationBadge} />
        </View>
      ) : null}
      {__DEV__ && process.env.EXPO_PUBLIC_STUDENT_PREVIEW === '1' && (
        <Text
          style={{
            fontWeight: '600',
            backgroundColor: '#eaf3fb',
            fontSize: 11,
            paddingVertical: 4,
            textAlign: 'center',
            color: blue,
          }}
        >
          DEMO · Dữ liệu mẫu, chưa tạo lịch hẹn thật
        </Text>
      )}
      <View style={{ flex: 1, backgroundColor: '#f3f6fa' }}>{children}</View>
      <View
        style={{
          flexDirection: 'row',
          paddingVertical: 5,
          borderTopColor: line,
          borderTopWidth: 1,
        }}
      >
        {tabs.map(([name, icon, label]) => {
          const selected = current === name;
          return (
            <Pressable
              key={name}
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityState={{ selected }}
              onPress={() => host.navigate({ name })}
              style={({ pressed }) => ({
                flex: 1,
                alignItems: 'center',
                gap: 4,
                paddingVertical: 5,
                opacity: pressed ? 0.6 : 1,
              })}
            >
              <View
                style={{
                  paddingVertical: 4,
                  paddingHorizontal: 15,
                  borderRadius: 18,
                  backgroundColor: selected ? '#e2f0fb' : 'transparent',
                }}
              >
                <Feather name={icon} color={selected ? blue : muted} size={21} />
              </View>
              <Text
                style={{
                  fontSize: 12,
                  color: selected ? blue : muted,
                  fontWeight: selected ? '700' : '500',
                }}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </SafeAreaView>
  );
}
async function scheduledAppointments(
  api: Host['api'],
  status: 'UPCOMING' | 'CHANGE_PENDING',
  signal: AbortSignal,
) {
  const rows = [];
  // The API returns the farthest appointments first.
  for (let page = 1; ; page++) {
    const result = await api.list(page, status, signal);
    rows.push(...result.items);
    if (page * result.page_size >= result.total) return rows;
  }
}

export function Dashboard({ host, epoch }: { host: Host; epoch: number }) {
  const { api } = host;
  const state = useRead(
    String(epoch),
    useCallback(
      async (signal) => {
        const [context, upcoming, pending] = await Promise.all([
          api.context(signal),
          scheduledAppointments(api, 'UPCOMING', signal),
          scheduledAppointments(api, 'CHANGE_PENDING', signal),
        ]);
        const now = Date.now();
        const item = [...upcoming, ...pending]
          .filter((r) => Date.parse(r.ends_at) > now)
          .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))[0];
        return { item, zone: context.timezone };
      },
      [api],
    ),
  );
  const item = state?.data?.item,
    zone = state?.data?.zone;
  const day = item && zone ? businessDay(item.starts_at, zone) : '';
  const time = (v: string) =>
    new Intl.DateTimeFormat('vi-VN', {
      timeZone: zone,
      hourCycle: 'h23',
      hour: '2-digit',
      minute: '2-digit',
      second: new Date(v).getUTCSeconds() ? '2-digit' : undefined,
    }).format(new Date(v));
  return (
    <ScrollView
      contentContainerStyle={{ padding: 18, gap: 18, paddingBottom: 32 }}
      refreshControl={<RefreshControl refreshing={!state} onRefresh={host.changed} />}
    >
      <Text
        accessibilityRole="header"
        style={{ fontSize: 25, lineHeight: 32, fontWeight: '700', color: ink, letterSpacing: -0.5 }}
      >
        Chào mừng{host.account ? ', ' + host.account.user.name : ''}.
      </Text>
      <View style={[styles.card, { padding: 20, gap: 18 }]}>
        <View style={styles.row}>
          <View style={styles.icon}>
            <Feather name="calendar" size={23} color={blue} />
          </View>
          <Text style={[styles.heading, { flex: 1, fontSize: 21 }]}>Đặt lịch tư vấn</Text>
        </View>
        <View style={{ gap: 11 }}>
          {['Chọn nhu cầu và cố vấn', 'Chọn ngày, giờ phù hợp', 'Xác nhận cuộc hẹn'].map(
            (text, i) => (
              <View key={text} style={styles.row}>
                <Text style={{ fontSize: 15, color: blue, fontWeight: '700' }}>{i + 1}.</Text>
                <Text style={[styles.sub, { flex: 1, fontSize: 15 }]}>{text}</Text>
              </View>
            ),
          )}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Bắt đầu đặt lịch"
          onPress={() => host.navigate({ name: 'booking' })}
          style={({ pressed }) => [
            styles.row,
            {
              paddingHorizontal: 16,
              minHeight: 50,
              borderRadius: 8,
              backgroundColor: pressed ? '#10476f' : blue,
              justifyContent: 'space-between',
            },
          ]}
        >
          <Text style={{ fontWeight: '700', color: 'white', fontSize: 16, flexShrink: 1 }}>
            Bắt đầu đặt lịch
          </Text>
          <Feather name="arrow-right" size={20} color="white" />
        </Pressable>
      </View>
      <View style={[styles.row, { justifyContent: 'space-between', flexWrap: 'wrap' }]}>
        <Text style={styles.heading}>Lịch hẹn sắp tới</Text>
        <Pressable
          accessibilityRole="button"
          hitSlop={10}
          onPress={() => host.navigate({ name: 'appointments' })}
        >
          <Text style={styles.link}>Xem lịch đã đặt</Text>
        </Pressable>
      </View>
      {!state ? (
        <Loading />
      ) : !state.data ? (
        <ErrorBox error={state.error} retry={host.changed} />
      ) : item ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Xem chi tiết lịch hẹn"
          onPress={() => host.navigate({ name: 'detail', id: item.id })}
          style={({ pressed }) => [styles.card, { opacity: pressed ? 0.75 : 1 }]}
        >
          <View style={styles.row}>
            <View
              style={{
                alignItems: 'center',
                backgroundColor: '#eaf3fb',
                padding: 9,
                borderRadius: 10,
                minWidth: 58,
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: '600', color: blue }}>
                Thg {Number(day.slice(5, 7))}
              </Text>
              <Text style={{ color: blue, fontSize: 24, fontWeight: '700' }}>{day.slice(-2)}</Text>
            </View>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={[styles.heading, { fontSize: 17 }]}>{item.purpose_name}</Text>
              <Text style={styles.sub}>{item.staff_name}</Text>
              {item.status === 'CHANGE_PENDING' && (
                <Text style={styles.sub}>Chờ phản hồi đổi lịch</Text>
              )}
            </View>
            <Feather name="chevron-right" size={19} color={muted} />
          </View>
          <View
            style={[
              styles.row,
              { flexWrap: 'wrap', borderTopWidth: 1, borderTopColor: line, paddingTop: 13 },
            ]}
          >
            <View style={[styles.row, { gap: 6 }]}>
              <Feather name="clock" size={16} color={blue} />
              <Text style={styles.sub}>
                {time(item.starts_at)} – {time(item.ends_at)}
              </Text>
            </View>
            <View style={[styles.row, { gap: 6, flexShrink: 1 }]}>
              <Feather name="map-pin" size={16} color={blue} />
              <Text style={[styles.sub, { flexShrink: 1 }]}>{room(item.location)}</Text>
            </View>
          </View>
        </Pressable>
      ) : (
        <View style={[styles.card, styles.row]}>
          <Feather name="calendar" size={22} color={blue} />
          <Text style={[styles.sub, { flex: 1 }]}>Bạn chưa có lịch hẹn sắp tới.</Text>
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Hỗ trợ"
        disabled={!host.support}
        onPress={() => host.support?.({ name: 'support' })}
        style={[styles.card, styles.row]}
      >
        <View style={styles.icon}>
          <Feather name="message-circle" color={blue} size={21} />
        </View>
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={[styles.heading, { fontSize: 16 }]}>Đề nghị hỗ trợ</Text>
          <Text style={styles.sub}>
            {host.support ? 'Gửi và theo dõi đề nghị của tôi' : 'Chưa kết nối'}
          </Text>
        </View>
        <Feather name="chevron-right" size={19} color={muted} />
      </Pressable>
    </ScrollView>
  );
}
