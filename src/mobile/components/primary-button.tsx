import { ActivityIndicator, Pressable, Text } from 'react-native';

export interface PrimaryButtonProps {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
}

export function PrimaryButton({
  label,
  onPress,
  disabled = false,
  busy = false,
}: PrimaryButtonProps) {
  const unavailable = disabled || busy;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: unavailable, busy }}
      accessibilityLabel={label}
      onPress={onPress}
      disabled={unavailable}
      style={{
        alignItems: 'center',
        backgroundColor: unavailable ? '#667085' : '#175cd3',
        borderRadius: 8,
        flexDirection: 'row',
        gap: 8,
        justifyContent: 'center',
        minHeight: 48,
        paddingHorizontal: 16,
      }}
    >
      {busy ? <ActivityIndicator color="#ffffff" /> : null}
      <Text style={{ color: '#ffffff', fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}
