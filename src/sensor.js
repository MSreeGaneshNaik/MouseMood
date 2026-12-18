// Desktop browser sensor. Records only positions, timings and facts about the
// element under the pointer (clickable, disabled, invalid). Never text, never
// key identities, never field values (a field's value is hashed in memory only,
// to notice "the same entry sent again after it failed").
const CLICKABLE = 'a[href],button,input,select,textarea,summary,label,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[onclick],[tabindex]:not([tabindex="-1"])';

function clickableAt(x, y) {
  const el = document.elementFromPoint(x, y);
  return el && el.closest ? el.closest(CLICKABLE) : null;
}
function isDisabled(el) {
  return !!(el && (el.disabled || el.getAttribute('aria-disabled') === 'true' || el.closest('fieldset[disabled]')));
}
const NAVSEL = 'nav,header,aside,[role=navigation],[role=menu],[role=menubar],[role=tablist]';
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

export function attachSensor(emit, { now = () => performance.now() } = {}) {
  const off = [];
  const on = (tgt, type, fn, opt = { capture: true, passive: true }) => { tgt.addEventListener(type, fn, opt); off.push(() => tgt.removeEventListener(type, fn, opt)); };
  let lastMoveT = 0, appAware = false;
  const failed = new WeakMap();   // field -> hash of the value that failed

  on(document, 'pointermove', e => {
    if (e.pointerType && e.pointerType !== 'mouse') return;   // desktop only for now
    const c = e.target && e.target.closest && e.target.closest(CLICKABLE) ? 1 : 0;
    const n = e.target && e.target.closest && e.target.closest(NAVSEL) ? 1 : 0;
    const list = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const p of (list.length ? list : [e])) {
      const t = now() - (e.timeStamp - p.timeStamp);
      if (t - lastMoveT < 4) continue;
      lastMoveT = t;
      emit({ type: 'move', t, x: p.clientX, y: p.clientY, c, n });
    }
  });

  on(document, 'pointerdown', e => {
    if (e.pointerType && e.pointerType !== 'mouse') return;
    if (e.button !== 0) return;
    const el = clickableAt(e.clientX, e.clientY);
    let near = false;
    if (!el) for (const [dx, dy] of [[30, 0], [-30, 0], [0, 30], [0, -30], [21, 21], [-21, 21], [21, -21], [-21, -21]]) if (clickableAt(e.clientX + dx, e.clientY + dy)) { near = true; break; }
    const k = !el ? 'nothing' : isDisabled(el) ? 'disabled' : 'ok';
    emit({ type: 'press', t: now(), x: e.clientX, y: e.clientY, k, near });
    // fallback "progress" for pages that never call signal(): a working submit or link
    if (!appAware && k === 'ok' && (el.matches('button[type=submit],input[type=submit]') || el.dataset.moodProgress !== undefined)) pendingSubmit = now();
    if (el && (el.matches('summary,[aria-expanded],[role=tab]'))) emit({ type: 'app', t: now(), s: 'nav', u: hash(location.pathname + '#' + (el.textContent || '').trim().slice(0, 40)), auto: true });
  });

  on(document, 'wheel', e => {
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * window.innerHeight : e.deltaY;
    emit({ type: 'wheel', t: now(), dy });
  });

  on(document, 'keydown', e => {
    const k = (e.metaKey || e.ctrlKey) && (e.key === 'f' || e.key === 'F') ? 'find' : e.metaKey || e.ctrlKey ? null : e.key === 'Backspace' || e.key === 'Delete' ? 'del' : e.key === 'Enter' ? 'enter' : e.key && e.key.length === 1 ? 'char' : null;
    if (!k) return;
    emit({ type: 'key', t: now(), k });
    if (k === 'enter' && e.target && 'value' in e.target) sent(e.target);
  });

  const sent = el => {
    const h = hash(String(el.value || ''));
    if (failed.has(el) && failed.get(el) === h) emit({ type: 'resubmit', t: now() });
    setTimeout(() => { if (isInvalid(el)) failed.set(el, h); else failed.delete(el); }, 50);
  };
  const isInvalid = el => el.getAttribute('aria-invalid') === 'true' || (el.validity && !el.validity.valid);
  on(document, 'submit', e => { for (const el of e.target.elements || []) if ('value' in el && el.type !== 'submit') sent(el); });
  on(document, 'invalid', () => emit({ type: 'invalid', t: now() }));
  const mo = new MutationObserver(ms => { for (const m of ms) if (m.target.getAttribute('aria-invalid') === 'true') emit({ type: 'invalid', t: now() }); });
  const watch = () => mo.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['aria-invalid'] });
  if (document.documentElement) watch(); else document.addEventListener('DOMContentLoaded', watch, { once: true });
  off.push(() => mo.disconnect());

  on(document, 'mouseout', e => { if (!e.relatedTarget) emit({ type: 'leave', t: now() }); });
  on(document, 'mouseover', e => { if (!e.relatedTarget) emit({ type: 'enter', t: now() }); });
  on(document, 'visibilitychange', () => emit({ type: document.hidden ? 'hidden' : 'visible', t: now() }));
  // ---- context the page shows without saying it (works on any site) ----
  // page changes (also single-page apps) -> nav; a submit not followed by an error -> progress;
  // a visible spinner or aria-busy -> busy; error text appearing -> error.
  let lastUrl = location.href, busy = false, lastErr = 0, pendingSubmit = 0;
  const BUSY = '[aria-busy="true"],[role=progressbar],.spinner,.loading,.loader,[class*="spinner"],[class*="Spinner"],[class*="loading"],[class*="Loading"]';
  const ERR = '[role=alert],[aria-live=assertive],.error,.alert-danger,.invalid-feedback,[class*="error"],[class*="Error"]';
  const visible = el => { const r = el.getBoundingClientRect(); return r.width > 4 && r.height > 4 && r.bottom > 0 && r.top < innerHeight && getComputedStyle(el).visibility !== 'hidden'; };
  const poll = setInterval(() => {
    if (location.href !== lastUrl) { lastUrl = location.href; emit({ type: 'app', t: now(), s: 'nav', u: hash(location.pathname + location.hash), auto: true }); }
    if (appAware) return;
    let b = false; try { for (const el of document.querySelectorAll(BUSY)) if (visible(el)) { b = true; break; } } catch { }
    if (b !== busy) { busy = b; emit({ type: 'app', t: now(), s: b ? 'busy' : 'idle', auto: true }); }
    if (pendingSubmit && now() - pendingSubmit > 1500) { pendingSubmit = 0; if (now() - lastErr > 1500) emit({ type: 'app', t: now(), s: 'progress', auto: true }); }
  }, 400);
  off.push(() => clearInterval(poll));
  const eo = new MutationObserver(ms => {
    if (appAware || now() - lastErr < 1000) return;
    for (const m of ms) for (const nd of m.addedNodes) {
      if (nd.nodeType !== 1) continue;
      const el = nd.matches(ERR) ? nd : nd.querySelector && nd.querySelector(ERR);
      if (el && (el.textContent || '').trim() && visible(el)) { lastErr = now(); emit({ type: 'app', t: now(), s: 'error', auto: true }); return; }
    }
  });
  const watchErr = () => eo.observe(document.documentElement, { subtree: true, childList: true });
  if (document.documentElement) watchErr(); else document.addEventListener('DOMContentLoaded', watchErr, { once: true });
  off.push(() => eo.disconnect());

  return {
    // The page can tell the model facts it would otherwise have to guess.
    signal(s) { appAware = true; emit({ type: 'app', t: now(), s }); },
    stop() { off.forEach(f => f()); },
  };
}
