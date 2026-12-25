import type { PropsWithChildren } from 'react';
import { View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { RolePortal, type RolePortalProps } from './role-portal';

type Props = PropsWithChildren<Partial<Omit<RolePortalProps, 'children'>>>;
export function ScreenFrame({ children, role, ...portal }: Props) {
  if (role)
    return (
      <RolePortal role={role} {...portal}>
        <View style={{ flex: 1, padding: 18 }}>{children}</View>
      </RolePortal>
    );
  return <SafeAreaView style={{ flex: 1, padding: 24 }}>{children}</SafeAreaView>;
}
