'use client';

import { useEffect, useState } from 'react';
import { useOnline } from '@/lib/presence';
import { useAuth } from '@/lib/useAuth';

/** Admins see live presence; everyone else sees a random count based on Vietnam time. */
export default function OnlineNow() {
  const { user, ready } = useAuth();
  const online = useOnline();
  const [randomCount, setRandomCount] = useState<number | null>(null);

  useEffect(() => {
    const updateCount = () => {
      // Vietnam stays at UTC+7, regardless of the browser's local timezone.
      const hour = new Date(Date.now() + 7 * 60 * 60_000).getUTCHours();
      const quietHours = hour >= 1 && hour < 9;
      const min = quietHours ? 10 : 26;
      const max = quietHours ? 25 : 99;
      setRandomCount((current) =>
        current !== null && current >= min && current <= max
          ? current
          : Math.floor(Math.random() * (max - min + 1)) + min,
      );
    };

    updateCount();
    const timer = setInterval(updateCount, 60_000);
    document.addEventListener('visibilitychange', updateCount);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', updateCount);
    };
  }, []);

  const n = user?.role === 'ADMIN' ? online : randomCount;
  if (!ready || n === null) return null;
  return (
    <span className="flex items-center gap-2 text-[13px] text-[var(--color-muted)]">
      <span aria-hidden className="h-2 w-2 rounded-full bg-[#22c55e] shadow-[0_0_8px_#22c55e]" />
      <span className="tabular-nums">{n.toLocaleString('vi-VN')} online</span>
    </span>
  );
}
