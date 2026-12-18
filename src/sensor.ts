// Desktop browser sensor. Records only positions, timings and facts about the
// element under the pointer (clickable, disabled, invalid). Never text, never
// key identities, never field values (a field's value is hashed in memory only,
// to notice "the same entry sent again after it failed").
import type { AppSignal, MoodEvent } from './types.ts';

const CLICKABLE = 'a[href],button,input,select,textarea,summary,label,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[onclick],[tabindex]:not([tabindex="-1"])';

function clickableAt(x: number, y: number): Element | null {
  const el = document.elementFromPoint(x, y);
  return el ? el.closest(CLICKABLE) : null;
}
function isDisabled(el: Element): boolean {
  return !!((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true' || el.closest('fieldset[disabled]'));
}
const NAVSEL = 'nav,header,aside,[role=navigation],[role=menu],[role=menubar],[role=tablist]';
function hash(s: string): number { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

export interface Sensor { signal(s: AppSignal): void; stop(): void }

export function attachSensor(emit: (e: MoodEvent) => void, { now = () => performance.now() } = {}): Sensor {
  const off: (() => void)[] = [];
  const on = <E extends Event>(tgt: EventTarget, type: string, fn: (e: E) => void, opt: AddEventListenerOptions = { capture: true, passive: true }) => { tgt.addEventListener(type, fn as EventListener, opt); off.push(() => tgt.removeEventListener(type, fn as EventListener, opt)); };
  let lastMoveT = 0, appAware = false;
  const failed = new WeakMap<Element, number>();   // field -> hash of the value that failed

  // declared up front: the handlers below use them
  let lastUrl = location.href, busy = false, lastErr = 0, pendingSubmit = 0, errDirty = false;
  const seenErr = new WeakSet<Element>();   // an error counts once, when it appears

  on<PointerEvent>(document, 'pointermove', e => {
    if (e.pointerType && e.pointerType !== 'mouse') return;   // desktop only for now
    const tg = e.target instanceof Element ? e.target : null;
    const c = tg?.closest(CLICKABLE) ? 1 : 0, n = tg?.closest(NAVSEL) ? 1 : 0;
    const list = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const p of (list.length ? list : [e])) {
      const t = now() - (e.timeStamp - p.timeStamp);
      if (t - lastMoveT < 4) continue;
      lastMoveT = t;
      emit({ type: 'move', t, x: p.clientX, y: p.clientY, c, n });
    }
  });

  on<PointerEvent>(document, 'pointerdown', e => {
    if (e.pointerType && e.pointerType !== 'mouse') return;
    if (e.button !== 0) return;
    const el = clickableAt(e.clientX, e.clientY);
    let near = false;
    if (!el) for (const [dx, dy] of [[30, 0], [-30, 0], [0, 30], [0, -30], [21, 21], [-21, 21], [21, -21], [-21, -21]]) if (clickableAt(e.clientX + dx, e.clientY + dy)) { near = true; break; }
    const k = !el ? 'nothing' : isDisabled(el) ? 'disabled' : 'ok';
    emit({ type: 'press', t: now(), x: e.clientX, y: e.clientY, k, near });
    // fallback "progress" for pages that never call signal(): a working submit or link
    if (!appAware && el && k === 'ok' && (el.matches('button[type=submit],input[type=submit]') || (el as HTMLElement).dataset?.moodProgress !== undefined)) pendingSubmit = now();
    if (el && (el.matches('summary,[aria-expanded],[role=tab]'))) emit({ type: 'app', t: now(), s: 'nav', u: hash(location.pathname + '#' + (el.textContent || '').trim().slice(0, 40)), auto: true });
  });

  on<WheelEvent>(document, 'wheel', e => {
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * window.innerHeight : e.deltaY;
    emit({ type: 'wheel', t: now(), dy });
  });

  on<KeyboardEvent>(document, 'keydown', e => {
    const k: 'find' | 'del' | 'enter' | 'char' | null = (e.metaKey || e.ctrlKey) && (e.key === 'f' || e.key === 'F') ? 'find' : e.metaKey || e.ctrlKey ? null : e.key === 'Backspace' || e.key === 'Delete' ? 'del' : e.key === 'Enter' ? 'enter' : e.key && e.key.length === 1 ? 'char' : null;
    if (!k) return;
    emit({ type: 'key', t: now(), k });
    if (k === 'enter' && e.target instanceof Element && 'value' in e.target) sent(e.target as HTMLInputElement);
  });

  const sent = (el: HTMLInputElement) => {
    const h = hash(String(el.value || ''));
    if (failed.has(el) && failed.get(el) === h) emit({ type: 'resubmit', t: now() });
    setTimeout(() => { if (isInvalid(el)) failed.set(el, h); else failed.delete(el); }, 50);
  };
  const isInvalid = (el: HTMLInputElement) => el.getAttribute('aria-invalid') === 'true' || (el.validity && !el.validity.valid);
  on<SubmitEvent>(document, 'submit', e => { const f = e.target as HTMLFormElement; for (const el of Array.from(f.elements || [])) if ('value' in el && (el as HTMLInputElement).type !== 'submit') sent(el as HTMLInputElement); });
  on(document, 'invalid', () => emit({ type: 'invalid', t: now() }));
  const mo = new MutationObserver(ms => { for (const m of ms) if ((m.target as Element).getAttribute('aria-invalid') === 'true') emit({ type: 'invalid', t: now() }); });
  const watch = () => mo.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['aria-invalid'] });
  if (document.documentElement) watch(); else document.addEventListener('DOMContentLoaded', watch, { once: true });
  off.push(() => mo.disconnect());

  // "leave" only when the pointer really left the window: moving into an iframe (a card field,
  // a video) also has no relatedTarget, but its position is still inside the window
  on<MouseEvent>(document, 'mouseout', e => { if (!e.relatedTarget && (e.clientX <= 0 || e.clientY <= 0 || e.clientX >= innerWidth - 1 || e.clientY >= innerHeight - 1)) emit({ type: 'leave', t: now() }); });
  on<MouseEvent>(document, 'mouseover', e => { if (!e.relatedTarget) emit({ type: 'enter', t: now() }); });
  on(document, 'visibilitychange', () => emit({ type: document.hidden ? 'hidden' : 'visible', t: now() }));
  if (document.hidden) emit({ type: 'hidden', t: now() });   // opened in a background tab
  // ---- context the page shows without saying it (works on any site) ----
  // page changes (also single-page apps) -> nav; a submit not followed by an error -> progress;
  // a visible spinner or aria-busy -> busy; error text appearing -> error.
  const BUSY = '[aria-busy="true"],[role=progressbar],.spinner,.loading,.loader,[class*="spinner"],[class*="Spinner"],[class*="loading"],[class*="Loading"]';
  const ERR = '[role=alert],[aria-live=assertive],.error,.alert-danger,.invalid-feedback,[class*="error"],[class*="Error"]';
  const visible = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 4 && r.height > 4 && r.bottom > 0 && r.top < innerHeight && getComputedStyle(el).visibility !== 'hidden'; };
  const poll = setInterval(() => {
    if (location.href !== lastUrl) { lastUrl = location.href; emit({ type: 'app', t: now(), s: 'nav', u: hash(location.pathname + location.hash), auto: true }); }
    if (appAware) return;
    let b = false; try { for (const el of document.querySelectorAll(BUSY)) if (visible(el)) { b = true; break; } } catch { }
    if (b !== busy) { busy = b; emit({ type: 'app', t: now(), s: b ? 'busy' : 'idle', auto: true }); }
    if (errDirty && now() - lastErr >= 1000) {        // one check per poll, however much the page changed
      errDirty = false;
      try { let fresh = false; for (const el of document.querySelectorAll(ERR)) if (!seenErr.has(el) && (el.textContent || '').trim() && visible(el)) { seenErr.add(el); fresh = true; } if (fresh) { lastErr = now(); emit({ type: 'app', t: now(), s: 'error', auto: true }); } } catch { }
    }
    if (pendingSubmit && now() - pendingSubmit > 1500) { pendingSubmit = 0; if (now() - lastErr > 1500) emit({ type: 'app', t: now(), s: 'progress', auto: true }); }
  }, 400);
  off.push(() => clearInterval(poll));
  // only marks the page as changed; the poll above does the (bounded) search
  // errors already on the page when we attach are not news: mark them seen so the first change doesn't report them
  try { for (const el of document.querySelectorAll(ERR)) seenErr.add(el); } catch { }
  const eo = new MutationObserver(() => { errDirty = true; });
  const watchErr = () => eo.observe(document.documentElement, { subtree: true, childList: true });
  if (document.documentElement) watchErr(); else document.addEventListener('DOMContentLoaded', watchErr, { once: true });
  off.push(() => eo.disconnect());

  return {
    // The page can tell the model facts it would otherwise have to guess.
    signal(s: AppSignal) { appAware = true; emit({ type: 'app', t: now(), s }); },
    stop() { off.forEach(f => f()); },
  };
}
