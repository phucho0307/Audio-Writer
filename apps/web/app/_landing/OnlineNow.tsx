'use client';

import { useEffect, useState } from 'react';
import { useOnline } from '@/lib/presence';
import { useAuth } from '@/lib/useAuth';

const SLOT_MS = 10 * 60_000;
const HOUR_MS = 60 * 60_000;

/** A number in [0, 1) that only depends on `n`, so every visitor gets the same one. */
function unit(n: number): number {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32;
}

/**
 * Same number for everyone for ten minutes, then the next. The hour picks a
 * level and each ten minutes moves a few around it, so it drifts instead of
 * jumping from 30 to 90.
 */
function demoCount(now: number): number {
  // Vietnam stays at UTC+7, regardless of the browser's local timezone.
  const hour = new Date(now + 7 * HOUR_MS).getUTCHours();
  const quietHours = hour >= 1 && hour < 9;
  const min = quietHours ? 10 : 26;
  const max = quietHours ? 25 : 99;
  // Slides from this hour's level to the next one's, so the hour has no jump either.
  const at = now / HOUR_MS;
  const from = unit(Math.floor(at));
  const to = unit(Math.floor(at) + 1);
  const level = min + (from + (to - from) * (at % 1)) * (max - min);
  const step = Math.round((unit(Math.floor(now / SLOT_MS)) - 0.5) * (quietHours ? 6 : 12));
  return Math.min(max, Math.max(min, Math.round(level) + step));
}

/** Admins see live presence; everyone else sees the demo count above. */
export default function OnlineNow() {
  const { user, ready } = useAuth();
  const online = useOnline();
  const [randomCount, setRandomCount] = useState<number | null>(null);

  useEffect(() => {
    const updateCount = () => setRandomCount(demoCount(Date.now()));
    updateCount();
    // Often enough to change within seconds of each ten-minute mark.
    const timer = setInterval(updateCount, 15_000);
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
