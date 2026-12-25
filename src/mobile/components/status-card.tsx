import { Text, View } from 'react-native';

export interface StatusCardProps {
  title: string;
  description?: string;
}

export function StatusCard({ title, description }: StatusCardProps) {
  return (
    <View style={{ gap: 12, paddingVertical: 24 }}>
      <Text accessibilityRole="header" style={{ fontSize: 24, fontWeight: '700' }}>
        {title}
      </Text>
      {description ? <Text>{description}</Text> : null}
    </View>
  );
}
