import { useSyncExternalStore } from 'react';

/** How many people have the site open, as of the last heartbeat. Null until known. */
let online: number | null = null;
const listeners = new Set<() => void>();

export function setOnline(n: number | null): void {
  if (n === online) return;
  online = n;
  for (const l of listeners) l();
}

export function useOnline(): number | null {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => online,
    () => null,
  );
}

/** This page load. A browser with two tabs open is still here when one closes. */
export const TAB = Math.floor(Math.random() * 2 ** 32).toString(16).padStart(8, '0');

const KEY = 'aw-visitor';
let id: string | null = null;

/** A random id for this browser. Says nothing about who it is. */
export function visitorId(): string | null {
  if (id) return id;
  try {
    id = localStorage.getItem(KEY);
    if (!id || !/^[0-9a-f-]{36}$/i.test(id)) {
      id = crypto.randomUUID();
      localStorage.setItem(KEY, id);
    }
  } catch {
    // Storage blocked: an id for this page load would count them again on
    // every visit, so they are not counted at all.
    id = null;
  }
  return id;
}
