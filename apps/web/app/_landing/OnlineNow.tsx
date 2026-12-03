'use client';

import { useEffect, useState } from 'react';
import { useOnline } from '@/lib/presence';
import { useAuth } from '@/lib/useAuth';

/** Admins see live presence; everyone else sees a random count from 26 to 99. */
export default function OnlineNow() {
  const { user, ready } = useAuth();
  const online = useOnline();
  const [randomCount, setRandomCount] = useState<number | null>(null);

  useEffect(() => {
    setRandomCount(Math.floor(Math.random() * 74) + 26);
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
