'use client';

import { useEffect } from 'react';
import Link from 'next/link';

/** A page that failed to draw. The header, the tabs and the music stay. */
export default function PageError({ error, reset }: { error: Error; reset: () => void }) {
  // A tab left open across an update asks for code that is gone. Loading the
  // page again is the cure, tried once.
  useEffect(() => {
    if (!/ChunkLoadError|Loading (CSS )?chunk|dynamically imported module/i.test(`${error.name} ${error.message}`)) return;
    try {
      const last = Number(sessionStorage.getItem('aw-reloaded') ?? 0);
      if (Date.now() - last < 60_000) return;
      sessionStorage.setItem('aw-reloaded', String(Date.now()));
    } catch {
      return;
    }
    window.location.reload();
  }, [error]);

  return (
    <main className="mx-auto flex max-w-[42rem] flex-col items-start gap-4 px-5 py-16 sm:px-8">
      <h1 className="display text-[1.8rem]">Trang này gặp trục trặc</h1>
      <p className="text-[15px] text-[var(--color-muted)]">Thử lại, hoặc quay về Khám phá. Chỗ bạn đang nghe dở vẫn được giữ.</p>
      <div className="flex flex-wrap gap-3">
        <button type="button" onClick={reset} className="btn btn-primary">Thử lại</button>
        <Link href="/kham-pha" className="btn btn-ghost">Khám phá</Link>
      </div>
    </main>
  );
}
