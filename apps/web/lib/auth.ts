import { API } from './env';

export type AuthUser = {
  id: string;
  handle: string;
  displayName: string;
  email: string;
  avatarUrl: string | null;
  locale: string;
  role: 'USER' | 'ADMIN';
  /** False for an email sign-up that has not clicked its link yet. */
  emailVerified?: boolean;
  premium?: boolean;
  premiumUntil?: string | null;
};

export type Providers = { google: boolean; password?: boolean; devUser: boolean };

/**
 * The access token lives here - a module variable, not React state and not
 * storage.
 *
 * `localStorage` would survive a tab close, which sounds convenient and is
 * exactly the problem: anything that manages to run script on the page can
 * read it. Memory dies with the tab, and the refresh cookie (which script
 * cannot touch) is what brings the session back. That is the whole reason the
 * cookie is httpOnly and the token is not.
 *
 * It is a module singleton rather than context because `call()` in api.ts is a
 * plain function, not a hook - the same reasoning as AsyncLocalStorage on the
 * API. React subscribes to it through `useSyncExternalStore`.
 */
let accessToken: string | null = null;
let user: AuthUser | null = null;
let ready = false;
/** When the access token stops working. */
let expiresAt = 0;
/** Failed renewals in a row, for spacing out the next try. */
let retries = 0;

const listeners = new Set<() => void>();
let refreshTimer: ReturnType<typeof setTimeout> | null = null;

function emit(): void {
  // A new object each time, so useSyncExternalStore sees a changed snapshot.
  snapshot = { user, ready };
  for (const l of listeners) l();
}

let snapshot: { user: AuthUser | null; ready: boolean } = { user, ready };

export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getSnapshot() {
  return snapshot;
}

/** Server render has no session; this must be referentially stable. */
const SERVER_SNAPSHOT = { user: null, ready: false };
export function getServerSnapshot() {
  return SERVER_SNAPSHOT;
}

export function getToken(): string | null {
  return accessToken;
}

function setSession(
  token: string | null,
  nextUser: AuthUser | null,
  expiresIn?: number,
): void {
  accessToken = token;
  expiresAt = token && expiresIn ? Date.now() + expiresIn * 1000 : 0;
  user = nextUser;
  retries = 0;
  ready = true;

  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = null;

  // Renew a minute early rather than waiting for a 401. Without this, someone
  // reading a chapter for fifteen minutes gets a failed request the moment
  // they act - the retry would recover it, but the pause is visible.
  if (token && expiresIn && expiresIn > 90) {
    refreshTimer = setTimeout(() => void refresh(), expiresIn * 1000 - EARLY_MS);
  }

  emit();
}

let inflight: Promise<string | null> | null = null;

/** How long one renewal may take, and how long to wait for another tab's. */
const RENEW_MS = 15_000;
const LOCK_MS = 5_000;
/** Renew when this little is left. */
const EARLY_MS = 60_000;

/**
 * Trade the refresh cookie for an access token.
 *
 * Single-flighted: three components mounting at once, or a burst of parallel
 * requests all hitting 401, must not each rotate the token.
 *
 * Only the API saying "this session is over" signs anyone out. No signal, a
 * server restarting or a busy moment says nothing about the session: the user
 * stays as they are and it is tried again.
 */
export function refresh(): Promise<string | null> {
  if (inflight) return inflight;
  inflight = oneTabAtATime(renew).finally(() => {
    inflight = null;
  });
  return inflight;
}

/** Tabs share one cookie that changes with every renewal, so they take turns. */
async function oneTabAtATime(work: () => Promise<string | null>): Promise<string | null> {
  if (typeof navigator === 'undefined' || !navigator.locks) return work();
  // A frozen tab may be holding its turn; after a while go anyway.
  const wait = new AbortController();
  const timer = setTimeout(() => wait.abort(), LOCK_MS);
  let started = false;
  try {
    return await navigator.locks.request('aw-refresh', { signal: wait.signal }, () => {
      started = true;
      clearTimeout(timer);
      return work();
    });
  } catch {
    return started ? null : work();
  } finally {
    clearTimeout(timer);
  }
}

async function renew(again = true): Promise<string | null> {
  let res: Response;
  let body: { accessToken?: string; expiresIn?: number; user?: AuthUser; code?: string } | null;
  try {
    res = await fetch(`${API}/auth/refresh`, {
      method: 'POST',
      credentials: 'include', // the whole point - send the httpOnly cookie
      cache: 'no-store',
      signal: AbortSignal.timeout(RENEW_MS),
    });
    body = await res.json().catch(() => null);
  } catch {
    return tryLater();
  }

  if (res.ok && body?.accessToken && body.user) {
    setSession(body.accessToken, body.user, body.expiresIn);
    return body.accessToken;
  }
  if (res.status === 401 && body?.code) {
    // Another tab changed the cookie while this was on its way: use the new one.
    if (body.code === 'REFRESH_STALE' && again) {
      await new Promise((r) => setTimeout(r, 800));
      return renew(false);
    }
    setSession(null, null);
    return null;
  }
  return tryLater();
}

/** Nothing was learned about the session. Keep it, and ask again: 3s, 6s, 12s ... two minutes. */
function tryLater(): null {
  const wait = Math.min(120_000, 3_000 * 2 ** retries++);
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => void refresh(), wait);
  if (Date.now() >= expiresAt) accessToken = null;
  if (!ready) {
    ready = true;
    emit();
  }
  return null;
}

// Timers stop in a hidden tab and on a locked phone, so the planned renewal
// can be long past on return: renew as soon as the page is back or online.
if (typeof window !== 'undefined') {
  const back = () => {
    if (document.visibilityState !== 'visible') return;
    const due = user ? Date.now() > expiresAt - EARLY_MS : retries > 0;
    if (due) void refresh();
  };
  document.addEventListener('visibilitychange', back);
  window.addEventListener('pageshow', back);
  window.addEventListener('online', back);
}

/**
 * Wait until the page knows who is signed in.
 *
 * The access token lives in memory, so every page load starts without one,
 * and `call()` only renews on a 401. But a private story fetched anonymously
 * is a 404, not a 401 - deliberately, so its existence is not confirmed to
 * strangers - which meant no renewal ever happened: creating a story (private
 * by default) and landing on its page showed "Story not found" to its own
 * author, as did reloading any private story. The first request of a page
 * now waits for the session to be restored. Single-flighted through
 * `refresh`, and a no-op once settled, so it costs one round trip per load.
 */
export async function ensureSession(): Promise<void> {
  if (!ready) await refresh();
  // Signed in with a token that has run out: a public page would quietly be
  // answered as if nobody were signed in, with no 401 to notice it by.
  else if (user && Date.now() > expiresAt - 5_000) await refresh();
}

// ---------------------------------------------------------------- the dialog

export type DialogMode = 'signin' | 'signup' | 'forgot';
export type DialogState = { open: boolean; mode: DialogMode; reason: string | null };
let dialog: DialogState = { open: false, mode: 'signin', reason: null };
const dialogListeners = new Set<() => void>();

export function subscribeDialog(fn: () => void): () => void {
  dialogListeners.add(fn);
  return () => dialogListeners.delete(fn);
}
export function getDialog(): DialogState {
  return dialog;
}
const CLOSED: DialogState = { open: false, mode: 'signin', reason: null };
export function getServerDialog(): DialogState {
  return CLOSED;
}
function setDialog(next: DialogState): void {
  dialog = next;
  for (const l of dialogListeners) l();
}

/**
 * Ask the reader to sign in, in a dialog over whatever they were doing.
 *
 * Every action that needs an account calls this: rating, forking, the
 * account button. `reason` says what they were trying to do ("Đăng nhập để
 * chấm sao"), which is the difference between a prompt and a wall. Safe to
 * pass straight to onClick - an event is not a string and is ignored.
 */
export function signIn(reason?: unknown, mode: DialogMode = 'signin'): void {
  setDialog({ open: true, mode, reason: typeof reason === 'string' ? reason : null });
}

export function closeSignIn(): void {
  setDialog({ ...dialog, open: false });
}

export function setSignInMode(mode: DialogMode): void {
  setDialog({ ...dialog, mode });
}

/** Thrown with the API's own message, which is already in Vietnamese. */
export class AuthError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
  }
}

type AuthBody = {
  accessToken?: string;
  expiresIn?: number;
  user?: AuthUser;
  email?: string;
  ticket?: string;
  message?: string | string[];
  code?: string;
};

/** POST to /auth/*, the API's own (Vietnamese) message on failure. */
async function authPost(path: string, body: object, token?: string | null): Promise<AuthBody> {
  let res: Response;
  try {
    res = await fetch(`${API}/auth/${path}`, {
      method: 'POST',
      credentials: 'include', // so a refresh cookie it sets is kept
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
  } catch {
    throw new AuthError('Không kết nối được máy chủ. Thử lại sau.');
  }
  const json = (await res.json().catch(() => ({}))) as AuthBody;
  if (!res.ok) {
    const msg = Array.isArray(json.message) ? json.message[0] : json.message;
    throw new AuthError(msg || 'Có lỗi xảy ra. Thử lại sau.', json.code);
  }
  return json;
}

/** Calls that end signed in: login, register, reset. */
async function passwordCall(path: string, body: object): Promise<void> {
  const json = await authPost(path, body);
  if (!json.accessToken || !json.user) throw new AuthError('Có lỗi xảy ra. Thử lại sau.');
  setSession(json.accessToken, json.user, json.expiresIn);
  closeSignIn();
}

/** Always "sent" from the user's side: the API does not say whether the address exists. */
export async function requestPasswordReset(email: string): Promise<void> {
  await authPost('password/forgot', { email });
}

export function resetPassword(token: string, password: string): Promise<void> {
  return passwordCall('password/reset', { token, password });
}

export async function verifyEmail(token: string): Promise<string> {
  const json = await authPost('verify', { token });
  // Signed in on this device: show the change without a reload.
  // (Not setSession: that would drop the token's renewal timer.)
  if (user && user.email === json.email) {
    user = { ...user, emailVerified: true };
    emit();
  }
  return json.email ?? '';
}

export async function resendVerification(): Promise<void> {
  await authPost('verify/send', {}, accessToken ?? (await refresh()));
}

export function signInWithPassword(email: string, password: string): Promise<void> {
  return passwordCall('login', { email, password });
}

/** Step one: a code goes to the address. The ticket ties the code to this browser. */
export async function startSignUp(email: string, password: string, displayName: string): Promise<{ ticket: string; email: string }> {
  const json = await authPost('register', { email, password, displayName });
  if (!json.ticket || !json.email) throw new AuthError('Có lỗi xảy ra. Thử lại sau.');
  return { ticket: json.ticket, email: json.email };
}

/** Step two: the account is made now, and signed in. */
export function confirmSignUp(ticket: string, code: string): Promise<void> {
  return passwordCall('register/confirm', { ticket, code });
}

export async function resendSignUpCode(ticket: string): Promise<void> {
  await authPost('register/resend', { ticket });
}

/** Full-page navigation, not fetch: the browser has to follow Google's redirects. */
export function signInWithGoogle(): void {
  // Google's round trip ends on the site's front page, wherever it started.
  // Remember where the reader was - a share link, a chapter - so they can be
  // put back there afterwards instead of losing it.
  try {
    sessionStorage.setItem(RETURN_KEY, window.location.pathname + window.location.search);
  } catch {
    // Storage blocked: they land on the front page, as before.
  }
  window.location.href = `${API}/auth/google`;
}

const RETURN_KEY = 'aw-return-to';

/** After sign-in: the page the reader left for it, once, if any. */
export function takeReturnPath(): string | null {
  try {
    const path = sessionStorage.getItem(RETURN_KEY);
    sessionStorage.removeItem(RETURN_KEY);
    // Same-site paths only - never a full URL.
    return path && path.startsWith('/') && !path.startsWith('//') ? path : null;
  } catch {
    return null;
  }
}

export async function signOut(): Promise<void> {
  try {
    await fetch(`${API}/auth/logout`, {
      method: 'POST',
      credentials: 'include',
    });
  } finally {
    // Clear locally even if the call failed - the token expires in minutes and
    // leaving the UI signed in would be a lie.
    setSession(null, null);
  }
}

export async function fetchProviders(): Promise<Providers> {
  try {
    const res = await fetch(`${API}/auth/providers`, { cache: 'no-store' });
    if (!res.ok) throw new Error();
    return (await res.json()) as Providers;
  } catch {
    return { google: false, devUser: false };
  }
}
