import Feather from '@expo/vector-icons/Feather';
import { useState, type ComponentProps, type PropsWithChildren, type ReactNode } from 'react';
import { Alert, Image, Keyboard, Modal, Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import husLogo from '../assets/hus-logo.png';
import type { NotificationBadge } from '../lib/session/session-provider';
import { NotificationBadgePill, NotificationBadgeStatus } from './notification-badge';

export const portalColors = {
  blue: '#185b8c',
  ink: '#152d43',
  muted: '#526578',
  line: '#dbe4ec',
  background: '#f3f6fa',
  pale: '#eaf3fb',
} as const;
export type PortalIcon = ComponentProps<typeof Feather>['name'];
export type PortalTab = { key: string; label: string; icon: PortalIcon };
export const STUDENT_TABS: PortalTab[] = [
  { key: 'home', label: 'Trang chủ', icon: 'home' },
  { key: 'booking', label: 'Đặt lịch', icon: 'calendar' },
  { key: 'appointments', label: 'Lịch đã đặt', icon: 'clock' },
  { key: 'profile', label: 'Hồ sơ', icon: 'user' },
];
export const STAFF_TABS: PortalTab[] = [
  { key: 'home', label: 'Trang chủ', icon: 'home' },
  { key: 'appointments', label: 'Lịch tư vấn', icon: 'calendar' },
  { key: 'preferences', label: 'Tiếp nhận', icon: 'inbox' },
  { key: 'unavailability', label: 'Lịch bận', icon: 'clock' },
  { key: 'profile', label: 'Hồ sơ', icon: 'user' },
];
export const ADMIN_TABS: PortalTab[] = [
  { key: 'home', label: 'Trang chủ', icon: 'home' },
  { key: 'accounts', label: 'Tài khoản', icon: 'users' },
  { key: 'catalog', label: 'Danh mục', icon: 'grid' },
  { key: 'support', label: 'Hỗ trợ', icon: 'inbox' },
  { key: 'settings', label: 'Cấu hình', icon: 'settings' },
];

interface Props extends PropsWithChildren {
  tabs: PortalTab[];
  current: string;
  onNavigate(key: string): void;
  onHome(): void;
  onInbox?: () => void;
  onLogout?: () => Promise<void>;
  onPassword?: () => void;
  badge?: NotificationBadge;
  disabled?: boolean;
  homeLabel?: string;
  banner?: ReactNode;
}
export function PortalShell({
  tabs,
  current,
  onNavigate,
  onHome,
  onInbox,
  onLogout,
  onPassword,
  badge,
  disabled = false,
  homeLabel = 'Cổng tư vấn HUS',
  banner,
  children,
}: Props) {
  const c = portalColors;
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: 'white' }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingHorizontal: 18,
          paddingVertical: 9,
          borderTopWidth: 3,
          borderTopColor: c.blue,
          borderBottomWidth: 1,
          borderBottomColor: c.line,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={homeLabel}
          accessibilityState={{ disabled }}
          disabled={disabled}
          onPress={onHome}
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
          accessibilityState={{ disabled: disabled || !onInbox }}
          disabled={disabled || !onInbox}
          onPress={onInbox}
          style={({ pressed }) => ({
            height: 44,
            width: 44,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: c.pale,
            borderRadius: 12,
            opacity: disabled || !onInbox ? 0.5 : pressed ? 0.65 : 1,
          })}
        >
          <Feather name="bell" color={c.blue} size={21} />
          {badge?.status === 'ready' && badge.count > 0 ? (
            <View style={{ position: 'absolute', top: -4, right: -4 }}>
              <NotificationBadgePill badge={badge} compact />
            </View>
          ) : null}
        </Pressable>
        <AccountSettings disabled={disabled} onPassword={onPassword} onLogout={onLogout} />
      </View>
      {badge?.status === 'loading' || badge?.status === 'error' ? (
        <View
          style={{
            paddingHorizontal: 18,
            paddingVertical: 6,
            backgroundColor: '#f8fafc',
            borderBottomWidth: 1,
            borderBottomColor: c.line,
          }}
        >
          <NotificationBadgeStatus badge={badge} />
        </View>
      ) : null}
      {banner}
      <View style={{ flex: 1, backgroundColor: c.background }}>{children}</View>
      <View
        style={{
          flexDirection: 'row',
          paddingVertical: 5,
          borderTopColor: c.line,
          borderTopWidth: 1,
        }}
      >
        {tabs.map((tab) => {
          const selected = current === tab.key;
          return (
            <Pressable
              key={tab.key}
              accessibilityRole="button"
              accessibilityLabel={tab.label}
              accessibilityState={{ selected, disabled }}
              disabled={disabled}
              onPress={() => onNavigate(tab.key)}
              style={({ pressed }) => ({
                flex: 1,
                alignItems: 'center',
                gap: 4,
                minHeight: 58,
                paddingVertical: 5,
                opacity: disabled ? 0.5 : pressed ? 0.6 : 1,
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
                <Feather name={tab.icon} color={selected ? c.blue : c.muted} size={21} />
              </View>
              <Text
                style={{
                  fontSize: 12,
                  lineHeight: 16,
                  color: selected ? c.blue : c.muted,
                  fontWeight: selected ? '700' : '500',
                  textAlign: 'center',
                  paddingHorizontal: 2,
                }}
              >
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </SafeAreaView>
  );
}

function AccountSettings({
  disabled,
  onPassword,
  onLogout,
}: Pick<Props, 'disabled' | 'onPassword' | 'onLogout'>) {
  const [open, setOpen] = useState(false);
  if (!onPassword && !onLogout) return null;
  const close = () => setOpen(false);
  return (
    <>
      <HeaderAction
        label="Cài đặt"
        icon="settings"
        disabled={Boolean(disabled)}
        onPress={() => {
          Keyboard.dismiss();
          setOpen(true);
        }}
      />
      {open && !disabled ? (
        <Modal visible transparent animationType="none" onRequestClose={close}>
          <View
            style={{
              flex: 1,
              justifyContent: 'center',
              padding: 24,
              backgroundColor: 'rgba(21,45,67,0.35)',
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Đóng bảng cài đặt"
              onPress={close}
              style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 }}
            />
            <View
              testID="account-settings-menu"
              accessibilityViewIsModal
              onAccessibilityEscape={close}
              style={{
                width: '100%',
                maxWidth: 360,
                alignSelf: 'center',
                padding: 16,
                gap: 8,
                borderRadius: 16,
                backgroundColor: 'white',
              }}
            >
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <Text
                  accessibilityRole="header"
                  style={{ fontSize: 21, fontWeight: '700', color: portalColors.ink }}
                >
                  Cài đặt
                </Text>
                <HeaderAction label="Đóng cài đặt" icon="x" disabled={false} onPress={close} />
              </View>
              {onPassword ? (
                <AccountChoice
                  label="Đổi mật khẩu"
                  icon="key"
                  onPress={() => {
                    close();
                    onPassword();
                  }}
                />
              ) : null}
              {onLogout ? (
                <AccountChoice
                  label="Đăng xuất"
                  icon="log-out"
                  onPress={() => {
                    close();
                    Alert.alert('Bạn có chắc muốn đăng xuất?', 'Các thay đổi chưa lưu sẽ bị bỏ.', [
                      { text: 'Ở lại', style: 'cancel' },
                      {
                        text: 'Đăng xuất',
                        style: 'destructive',
                        onPress: () =>
                          void onLogout().catch(() =>
                            Alert.alert('Chưa thể đăng xuất', 'Hãy kiểm tra kết nối rồi thử lại.'),
                          ),
                      },
                    ]);
                  }}
                />
              ) : null}
            </View>
          </View>
        </Modal>
      ) : null}
    </>
  );
}

function AccountChoice({
  label,
  icon,
  onPress,
}: {
  label: string;
  icon: PortalIcon;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 56,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
        paddingHorizontal: 14,
        paddingVertical: 12,
        borderRadius: 10,
        backgroundColor: pressed ? portalColors.pale : 'white',
        borderWidth: 1,
        borderColor: portalColors.line,
      })}
    >
      <Feather name={icon} size={21} color={portalColors.blue} />
      <Text style={{ color: portalColors.ink, fontSize: 16, fontWeight: '600', flex: 1 }}>
        {label}
      </Text>
      <Feather name="chevron-right" size={18} color={portalColors.muted} />
    </Pressable>
  );
}

function HeaderAction({
  label,
  icon,
  disabled,
  onPress,
}: {
  label: string;
  icon: PortalIcon;
  disabled: boolean;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 12,
        backgroundColor: portalColors.pale,
        opacity: disabled ? 0.5 : pressed ? 0.65 : 1,
      })}
    >
      <Feather name={icon} size={21} color={portalColors.blue} />
    </Pressable>
  );
}

export function PortalMenuItem({
  title,
  description,
  icon,
  onPress,
  disabled = false,
}: {
  title: string;
  description: string;
  icon: PortalIcon;
  onPress(): void;
  disabled?: boolean;
}) {
  const c = portalColors;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
        padding: 16,
        minHeight: 82,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: c.line,
        backgroundColor: pressed ? c.pale : 'white',
        opacity: disabled ? 0.5 : 1,
      })}
    >
      <View
        style={{
          width: 44,
          height: 44,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: c.pale,
          borderRadius: 10,
        }}
      >
        <Feather name={icon} size={21} color={c.blue} />
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={{ color: c.ink, fontSize: 16, fontWeight: '700' }}>{title}</Text>
        <Text style={{ color: c.muted, fontSize: 13, lineHeight: 19 }}>{description}</Text>
      </View>
      <Feather name="chevron-right" size={19} color={c.muted} />
    </Pressable>
  );
}
