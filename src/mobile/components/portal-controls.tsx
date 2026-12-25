import Feather from '@expo/vector-icons/Feather';
import { Alert, Pressable, Text, View } from 'react-native';
import { PrimaryButton } from './primary-button';

export function Toolbar({
  title,
  back,
  refresh,
  disabled = false,
}: {
  title: string;
  back: () => void;
  refresh?: () => void;
  disabled?: boolean;
}) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: -6 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Quay lại"
        onPress={back}
        style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}
      >
        <Feather name="arrow-left" size={23} color="#185b8c" />
      </Pressable>
      <Text
        accessibilityRole="header"
        style={{ flex: 1, fontSize: 22, letterSpacing: -0.4, fontWeight: '700', color: '#152d43' }}
      >
        {title}
      </Text>
      {refresh && (
        <Pressable
          disabled={disabled}
          accessibilityRole="button"
          accessibilityLabel="Làm mới"
          onPress={refresh}
          style={{
            minWidth: 44,
            minHeight: 44,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: disabled ? 0.4 : 1,
          }}
        >
          <Feather name="refresh-cw" size={19} color="#185b8c" />
        </Pressable>
      )}
    </View>
  );
}

export function LogoutButton({ leave, busy }: { leave: () => void; busy?: boolean }) {
  return (
    <PrimaryButton
      variant="outline"
      label="Đăng xuất"
      busy={busy}
      onPress={() =>
        Alert.alert('Bạn có chắc muốn đăng xuất?', undefined, [
          { text: 'Ở lại', style: 'cancel' },
          { text: 'Đăng xuất', style: 'destructive', onPress: leave },
        ])
      }
    />
  );
}
