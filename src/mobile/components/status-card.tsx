import { Text, View } from 'react-native';

export interface StatusCardProps {
  title: string;
  description: string;
}

export function StatusCard({ title, description }: StatusCardProps) {
  return (
    <View
      style={{
        gap: 8,
        padding: 18,
        backgroundColor: 'white',
        borderWidth: 1,
        borderColor: '#dbe4ec',
        borderRadius: 12,
      }}
    >
      <Text
        accessibilityRole="header"
        style={{ color: '#152d43', fontSize: 22, fontWeight: '700' }}
      >
        {title}
      </Text>
      <Text style={{ color: '#526578', fontSize: 15, lineHeight: 22 }}>{description}</Text>
    </View>
  );
}
