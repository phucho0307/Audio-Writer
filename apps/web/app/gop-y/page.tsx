'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, type FeedbackKind } from '@/lib/api';
import { useAuth } from '@/lib/useAuth';

const KINDS: { id: FeedbackKind; label: string; hint: string }[] = [
  { id: 'BUG', label: 'Báo lỗi', hint: 'Bạn đang làm gì, và điều gì xảy ra?' },
  { id: 'IDEA', label: 'Ý tưởng', hint: 'Bạn muốn Nhịp Bút có thêm gì?' },
  { id: 'OTHER', label: 'Khác', hint: 'Bạn muốn nói gì với Nhịp Bút?' },
];
const MAX = 2000;

/** Open to everyone: someone who cannot sign in is exactly who needs to say so. */
export default function FeedbackPage() {
  const { user, ready } = useAuth();
  const [kind, setKind] = useState<FeedbackKind>('BUG');
  const [body, setBody] = useState('');
  const [contact, setContact] = useState('');
  const [from, setFrom] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const tu = new URLSearchParams(window.location.search).get('tu');
    // The same rule as the API: a path here, or nothing.
    if (tu && /^\/(?![/\\])\S{0,199}$/.test(tu)) setFrom(tu);
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.sendFeedback({ kind, body, page: from, ...(!user && contact.trim() ? { contact: contact.trim() } : {}) });
      setSent(true);
      setBody('');
    } catch (err) {
      setError((err as Error).message || 'Chưa gửi được. Thử lại sau.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-[60vh] max-w-xl flex-col gap-6 px-5 py-12 sm:px-8">
      <header className="flex flex-col gap-2">
        <h1 className="display text-[2rem] leading-tight">Góp ý cho Nhịp Bút</h1>
        <p className="text-[14.5px] leading-relaxed text-[var(--color-muted)]">
          Gặp lỗi hay có ý tưởng? Gửi cho chúng tôi. Góp ý không hiện công khai.
        </p>
      </header>

      {sent ? (
        <div className="flex flex-col gap-4" role="status">
          <p className="rounded-md border border-[var(--color-accent-line)] bg-[var(--color-accent-soft)] p-4 text-[14.5px] leading-relaxed">
            Đã nhận góp ý. Cảm ơn bạn!
          </p>
          <div className="flex flex-wrap gap-3">
            <button type="button" onClick={() => setSent(false)} className="btn btn-ghost">Gửi góp ý khác</button>
            <Link href={from ?? '/kham-pha'} className="btn btn-primary">Quay lại</Link>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div role="group" aria-label="Loại góp ý" className="flex flex-wrap gap-2">
            {KINDS.map((k) => (
              <button
                key={k.id}
                type="button"
                aria-pressed={kind === k.id}
                onClick={() => setKind(k.id)}
                className={`rounded-full border px-4 py-1.5 text-[13px] transition-colors ${
                  kind === k.id
                    ? 'border-[var(--color-accent)] bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
                    : 'border-[var(--color-line-strong)] text-[var(--color-muted)] hover:text-[var(--color-ink)]'
                }`}
              >
                {k.label}
              </button>
            ))}
          </div>

          <label className="flex flex-col gap-1.5">
            <span className="flex justify-between text-[12.5px] text-[var(--color-muted)]">
              Nội dung
              <span className="tabular-nums text-[var(--color-faint)]">{body.length}/{MAX}</span>
            </span>
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              maxLength={MAX}
              rows={7}
              required
              placeholder={KINDS.find((k) => k.id === kind)!.hint}
              className="field resize-y leading-relaxed"
            />
          </label>

          {ready && !user && (
            <label className="flex flex-col gap-1.5">
              <span className="text-[12.5px] text-[var(--color-muted)]">Email để chúng tôi trả lời (không bắt buộc)</span>
              <input
                type="email"
                value={contact}
                onChange={(e) => setContact(e.target.value)}
                maxLength={254}
                autoComplete="email"
                placeholder="ban@email.com"
                className="field"
              />
            </label>
          )}

          {error && <p role="alert" className="text-[12.5px] text-[var(--color-son)]">{error}</p>}
          <button type="submit" disabled={busy || body.trim().length < 5} className="btn btn-primary self-start">
            {busy ? 'Đang gửi…' : 'Gửi góp ý'}
          </button>
        </form>
      )}
    </main>
  );
}
