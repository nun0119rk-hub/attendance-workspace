import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: '勤務表管理',
  description: '勤怠打刻、勤務表、週報と承認を管理します。',
  robots: { index: false, follow: false },
};

export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ja"><body>{children}</body></html>;
}
