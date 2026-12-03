'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { PMDoc } from './prose';

/**
 * Unsaved writing, kept in this browser until it becomes a chapter.
 *
 * Closing the tab, reloading, or a phone dropping the page used to lose every
 * word typed since the last save. Kept per account and per place (a branch, a
 * fork not made yet, a chapter being edited), so nothing turns up in another
 * story or under another person's name.
 */
export interface Kept {
  doc: PMDoc;
  title?: string;
  at: number;
}

const PREFIX = 'aw-draft:';
const WAIT_MS = 500;

export const draftKey = (userId: string, place: string) => `${PREFIX}${userId}:${place}`;

export function keptDraft(key: string | null): Kept | null {
  if (!key) return null;
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null') as Kept | null;
    return v?.doc?.type === 'doc' ? v : null;
  } catch {
    return null;
  }
}

export function useAutosave(key: string | null) {
  /** When the last save landed, 'failed', or null before there is one. */
  const [saved, setSaved] = useState<number | 'failed' | null>(null);
  const waiting = useRef<{ key: string; value: Kept } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const w = waiting.current;
    waiting.current = null;
    if (!w) return;
    try {
      localStorage.setItem(w.key, JSON.stringify(w.value));
      setSaved(w.value.at);
    } catch {
      setSaved('failed'); // storage full, or blocked by the browser
    }
  }, []);

  /** Typing: written shortly after it pauses, or at once if the page is leaving. */
  const keep = useCallback(
    (doc: PMDoc, title?: string) => {
      if (!key) return;
      waiting.current = { key, value: { doc, title, at: Date.now() } };
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, WAIT_MS);
    },
    [key, flush],
  );

  /** It is a chapter now, or was thrown away on purpose. */
  const forget = useCallback(() => {
    clearTimeout(timer.current);
    waiting.current = null;
    setSaved(null);
    try {
      if (key) localStorage.removeItem(key);
    } catch {}
  }, [key]);

  useEffect(() => {
    const hidden = () => document.visibilityState === 'hidden' && flush();
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', hidden);
      flush();
    };
  }, [flush]);

  return { saved, keep, forget };
}

export function savedLabel(saved: number | 'failed' | null): string | null {
  if (saved === null) return null;
  if (saved === 'failed') return 'Trình duyệt này không cho tự lưu. Nhớ bấm lưu trước khi rời trang.';
  const at = new Date(saved).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  return `Đã tự lưu nháp trên máy này lúc ${at}`;
}
