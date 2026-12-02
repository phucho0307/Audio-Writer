import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Góp ý',
  description: 'Báo lỗi hoặc gửi ý tưởng cho Nhịp Bút.',
};

export default function FeedbackLayout({ children }: { children: React.ReactNode }) {
  return children;
}
