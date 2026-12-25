import { ActivityIndicator, Pressable, Text } from 'react-native';

export interface PrimaryButtonProps {
  variant?: 'solid' | 'outline' | 'option' | 'danger';
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
}

export function PrimaryButton({
  variant = 'solid',
  label,
  onPress,
  disabled = false,
  busy = false,
}: PrimaryButtonProps) {
  const solid = variant === 'solid' || variant === 'danger';
  const color = disabled ? '#526578' : solid ? 'white' : '#185b8c';
  const unavailable = disabled || busy;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: unavailable, busy }}
      accessibilityLabel={label}
      onPress={onPress}
      disabled={unavailable}
      style={({ pressed }) => ({
        alignItems: 'center',
        backgroundColor: disabled
          ? '#e7edf3'
          : variant === 'danger'
            ? '#a3342a'
            : solid
              ? '#185b8c'
              : 'white',
        opacity: pressed ? 0.72 : 1,
        borderWidth: solid ? 0 : 1,
        borderColor: '#cadce9',
        paddingVertical: 11,
        borderRadius: 8,
        flexDirection: 'row',
        gap: 8,
        justifyContent: variant === 'option' ? 'space-between' : 'center',
        minHeight: 48,
        paddingHorizontal: 16,
      })}
    >
      {busy ? <ActivityIndicator color={color} /> : null}
      <Text
        style={{
          color,
          flexShrink: 1,
          fontSize: 15,
          lineHeight: 21,
          textAlign: variant === 'option' ? 'left' : 'center',
          fontWeight: '600',
        }}
      >
        {label}
      </Text>
      {variant === 'option' && <Text style={{ color, fontSize: 22 }}>›</Text>}
    </Pressable>
  );
}
