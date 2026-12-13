/**
 * Is a person here, or a program that opened the page and left?
 *
 * About half the "guests" opened the site every seven minutes, day and night,
 * under a new id each time, and were gone at once. So nobody is counted until
 * they touch the page or keep it in front of them for ten seconds.
 *
 * It only decides what is counted: nobody is blocked, and a robot that
 * pretends well enough still passes.
 */
const STAYED_MS = 10_000;
/** Things only a hand does. Not `scroll`, which the page's own code causes too. */
const HAND = ['pointerdown', 'pointermove', 'touchstart', 'wheel', 'keydown'] as const;
/** Set once this tab has been counted, so a reload does not ask again. */
export const COUNTED = 'aw-visit-open';

let proven = false;
const waiting = new Set<() => void>();
let watching = false;

function prove(): void {
  proven = true;
  for (const run of [...waiting]) run();
  waiting.clear();
}

function watch(): void {
  if (watching) return;
  watching = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const look = () => {
    clearTimeout(timer);
    if (document.visibilityState === 'visible') timer = setTimeout(done, STAYED_MS);
  };
  // A script can send these events too; the browser marks which are real.
  const hand = (e: Event) => {
    if (e.isTrusted) done();
  };
  function done() {
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', look);
    for (const h of HAND) window.removeEventListener(h, hand, true);
    prove();
  }
  document.addEventListener('visibilitychange', look);
  for (const h of HAND) window.addEventListener(h, hand, { capture: true, passive: true });
  look();
}

/** Runs `then` once a person is here: at once if that is already known. Returns a way to call it off. */
export function whenPerson(then: () => void): () => void {
  // A browser that says a program is driving it.
  if (navigator.webdriver) return () => {};
  if (!proven) {
    try {
      proven = sessionStorage.getItem(COUNTED) === '1';
    } catch {}
  }
  if (proven) {
    then();
    return () => {};
  }
  const run = () => then();
  waiting.add(run);
  watch();
  return () => void waiting.delete(run);
}
