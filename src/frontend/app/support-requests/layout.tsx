import type { ReactNode } from 'react';
import { PortalShell } from '@/components/portal-shell';

export default function SupportLayout({ children }: { children: ReactNode }) {
  return <PortalShell section="support">{children}</PortalShell>;
}
