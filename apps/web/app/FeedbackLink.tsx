'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

/** To the feedback page, carrying where the reader was when something came up. */
export default function FeedbackLink({ className }: { className?: string }) {
  const path = usePathname();
  const from = path && path !== '/gop-y' ? `?tu=${encodeURIComponent(path)}` : '';
  return (
    <Link href={`/gop-y${from}`} className={className}>
      Góp ý
    </Link>
  );
}
