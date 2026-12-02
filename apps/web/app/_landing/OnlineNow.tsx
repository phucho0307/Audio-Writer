'use client';

import { useOnline } from '@/lib/presence';

/** A real number, from heartbeats. Nothing until there is one. */
export default function OnlineNow() {
  const n = useOnline();
  if (!n) return null;
  return (
    <span className="flex items-center gap-2 text-[13px] text-[var(--color-muted)]">
      <span aria-hidden className="h-2 w-2 rounded-full bg-[#22c55e] shadow-[0_0_8px_#22c55e]" />
      <span className="tabular-nums">{n.toLocaleString('vi-VN')} online</span>
    </span>
  );
}
