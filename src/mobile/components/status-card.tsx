import { Text, View } from 'react-native';

export interface StatusCardProps {
  title: string;
  description?: string;
}

export function StatusCard({ title, description }: StatusCardProps) {
  return (
    <View style={{ gap: 8, paddingVertical: 6 }}>
      <Text
        accessibilityRole="header"
        style={{ fontSize: 25, fontWeight: '700', color: '#152d43' }}
      >
        {title}
      </Text>
      {description ? (
        <Text style={{ color: '#526578', fontSize: 14, lineHeight: 21 }}>{description}</Text>
      ) : null}
    </View>
  );
}
