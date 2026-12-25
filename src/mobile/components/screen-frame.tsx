import type { PropsWithChildren } from 'react';
import { SafeAreaView } from 'react-native-safe-area-context';

export function ScreenFrame({ children }: PropsWithChildren) {
  return (
    <SafeAreaView style={{ flex: 1, padding: 18, backgroundColor: '#f3f6fa' }}>
      {children}
    </SafeAreaView>
  );
}
