// Live benchmark: scripted agents use 20 real public practice websites in headless
// Chrome, with our sensor injected into every page. Each agent plays calm use and
// planted episodes; the driver writes down exactly when each episode ran, so the
// ground truth comes from the script. Raw events are saved and scored afterwards.
//
//   node bench/agents.mjs [parallel] [secondsPerSession]
// Motor model here is deliberately different from the training simulator
// (Bezier paths with sine easing instead of minimum-jerk reaches), and the agent
// personas sit partly outside the simulator's ranges.
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';

export const SITES = [
  'https://www.saucedemo.com/',
  'https://the-internet.herokuapp.com/dynamic_controls',
  'https://demoqa.com/text-box',
  'https://automationexercise.com/',
  'https://practicetestautomation.com/practice-test-login/',
  'https://demo.playwright.dev/todomvc/',
  'https://parabank.parasoft.com/parabank/index.htm',
  'https://opensource-demo.orangehrmlive.com/',
  'https://practice.expandtesting.com/',
  'https://www.uitestingplayground.com/',
  'https://demowebshop.tricentis.com/',
  'https://testpages.eviltester.com/styled/index.html',
  'https://automationintesting.online/',
  'https://webdriveruniversity.com/',
  'https://www.selenium.dev/selenium/web/web-form.html',
  'https://testautomationpractice.blogspot.com/',
  'https://todomvc.com/examples/react/dist/',
  'https://bonigarcia.dev/selenium-webdriver-java/web-form.html',
  'https://www.globalsqa.com/angularJs-protractor/BankingProject/',
  'https://qa-practice.razvanvancea.ro/',
];
export const AGENTS = [
  { name: 'steady',  speed: 1.0, tremor: 0.6, hz: 60, overshoot: 0.2, typeGap: 160, bend: 0.15 },
  { name: 'speedy',  speed: 1.9, tremor: 0.4, hz: 90, overshoot: 0.35, typeGap: 90, bend: 0.1 },
  { name: 'careful', speed: 0.45, tremor: 1.8, hz: 60, overshoot: 0.1, typeGap: 300, bend: 0.25 },
  { name: 'jittery', speed: 1.1, tremor: 2.6, hz: 75, overshoot: 0.6, typeGap: 140, bend: 0.2 },
  { name: 'glider',  speed: 0.7, tremor: 0.3, hz: 60, overshoot: 0.05, typeGap: 200, bend: 0.35 },
];
const EPISODES = ['frustrated', 'blocked', 'confused', 'lost', 'waiting'];
const W = 1366, H = 800;
const sleep = ms => new Promise(r => setTimeout(r, ms));
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

const BUNDLE = fs.readFileSync(new URL('../dist/mouse-mood.js', import.meta.url), 'utf8');
const BOOT = `
  window.__mmBuf = [];
  MouseMood.attachSensor(e => window.__mmBuf.push(e), { now: () => performance.timeOrigin + performance.now() });
  window.__mmBuf.push({ type: 'app', s: 'nav', t: Date.now(), auto: true });
  const flush = () => { if (window.__mmBuf.length && window.__mmEmit) { const b = window.__mmBuf; window.__mmBuf = []; window.__mmEmit(b); } };
  setInterval(flush, 300); addEventListener('pagehide', flush);
`;

const TARGETS = () => {
  const out = [], sel = 'a[href],button,input,select,textarea,[role=button],summary,label,h1,h2,h3,p,img';
  for (const el of document.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
    const tag = el.tagName.toLowerCase();
    const kind = /^(h1|h2|h3|p|img)$/.test(tag) ? 'dead' : tag === 'a' ? (el.host === location.host ? 'link' : 'extlink') : (tag === 'input' && /^(text|email|password|search|number|tel|url|)$/.test(el.type)) || tag === 'textarea' ? 'field' : 'button';
    const disabled = !!(el.disabled || el.getAttribute('aria-disabled') === 'true');
    if (kind === 'button' && el.type === 'submit' && el.form && el.form.action && new URL(el.form.action, location.href).host !== location.host) continue;
    const nav = !!el.closest('nav,header,aside,[role=navigation],[role=menu],[role=menubar],[role=tablist]');
    out.push({ x: r.left, y: r.top, w: Math.min(r.width, 600), h: Math.min(r.height, 200), kind, disabled, nav });
  }
  return out;
};

class Agent {
  constructor(page, persona, seed) { this.page = page; this.p = persona; this.R = rng(seed); this.x = W / 2; this.y = H / 2; this.segs = []; }
  pick(a) { return a[Math.floor(this.R() * a.length)]; }
  async targets() { try { return await this.page.evaluate(TARGETS); } catch { await sleep(800); return []; } }
  async moveTo(tx, ty, speed = 1) {
    const R = this.R, p = this.p;
    tx = Math.max(3, Math.min(W - 3, tx)); ty = Math.max(3, Math.min(H - 3, ty));
    const D = Math.hypot(tx - this.x, ty - this.y); if (D < 2) return;
    const dur = (180 + 140 * Math.log2(1 + D / 40)) / (p.speed * speed) * (0.8 + R() * 0.4);
    const sx = this.x, sy = this.y, nx = -(ty - sy) / D, ny = (tx - sx) / D;
    const b1 = (R() - 0.5) * 2 * p.bend * D, b2 = (R() - 0.5) * 2 * p.bend * D;
    const c1 = [sx + (tx - sx) * 0.3 + nx * b1, sy + (ty - sy) * 0.3 + ny * b1], c2 = [sx + (tx - sx) * 0.7 + nx * b2, sy + (ty - sy) * 0.7 + ny * b2];
    const over = R() < p.overshoot && D > 120;
    const ex = over ? tx + (tx - sx) / D * (8 + R() * 25) : tx, ey = over ? ty + (ty - sy) / D * (8 + R() * 25) : ty;
    const t0 = Date.now();
    for (;;) {
      const u = Math.min(1, (Date.now() - t0) / dur), s = 0.5 - 0.5 * Math.cos(Math.PI * u), k = 1 - s;
      const x = k ** 3 * sx + 3 * k * k * s * c1[0] + 3 * k * s * s * c2[0] + s ** 3 * ex + (R() - 0.5) * p.tremor * 2;
      const y = k ** 3 * sy + 3 * k * k * s * c1[1] + 3 * k * s * s * c2[1] + s ** 3 * ey + (R() - 0.5) * p.tremor * 2;
      await this.page.mouse.move(x, y); this.x = x; this.y = y;
      if (u >= 1) break;
      await sleep(1000 / p.hz);
    }
    if (over) { await sleep(80 + R() * 120); await this.moveTo(tx, ty, 0.7); }
  }
  async moveIn(t, speed) { await this.moveTo(t.x + t.w * (0.3 + this.R() * 0.4), t.y + t.h * (0.3 + this.R() * 0.4), speed); }
  async click() { try { await this.page.mouse.down(); await sleep(50 + this.R() * 80); await this.page.mouse.up(); } catch { } }
  async type(n, delP = 0.08) {
    const letters = 'abcdefghijklmnopqrstuvwxyz ';
    for (let i = 0; i < n; i++) {
      try { if (this.R() < delP) await this.page.keyboard.press('Backspace'); else await this.page.keyboard.type(letters[Math.floor(this.R() * letters.length)]); } catch { }
      await sleep(this.p.typeGap * (0.5 + this.R()));
    }
  }
  async wheel(dy) { try { await this.page.mouse.wheel({ deltaY: dy }); } catch { } }
  async fidget(ms) { const end = Date.now() + ms; while (Date.now() < end) { if (this.R() < 0.35) await this.moveTo(this.x + (this.R() - 0.5) * 50, this.y + (this.R() - 0.5) * 30, 0.4); await sleep(400 + this.R() * 1500); } }
  safe(ts) { return ts.filter(t => t.kind !== 'extlink' && t.kind !== 'link' && t.kind !== 'dead'); }

  async calm(ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const ts = await this.targets(), r = this.R();
      if (!ts.length) { await sleep(500); continue; }
      if (r < 0.3) { const f = ts.filter(t => t.kind === 'field' && !t.disabled); if (f.length) { await this.moveIn(this.pick(f)); await sleep(150 + this.R() * 300); await this.click(); await this.type(3 + Math.floor(this.R() * 12)); } }
      else if (r < 0.5) { await this.moveTo(200 + this.R() * (W - 400), 150 + this.R() * (H - 300), 0.8); for (let i = 0; i < 2 + this.R() * 6; i++) { await this.wheel(80 + this.R() * 100); await sleep(250 + this.R() * 900); } await this.fidget(1500 + this.R() * 4000); }
      else if (r < 0.75) { const b = this.safe(ts).filter(t => !t.disabled && t.kind === 'button'); const t = b.length ? this.pick(b) : this.pick(ts); await this.moveIn(t); await sleep(150 + this.R() * 400); if (t.kind !== 'extlink') await this.click(); await sleep(400 + this.R() * 1500); }
      else if (r < 0.85) { const l = ts.filter(t => t.kind === 'link'); if (l.length && this.R() < 0.5) { await this.moveIn(this.pick(l)); await sleep(200); await this.click(); await sleep(1500 + this.R() * 2000); } else await this.moveIn(this.pick(ts), 1.3); }
      else if (r < 0.93) { await this.fidget(2000 + this.R() * 5000); }
      else { const b = this.safe(ts).filter(t => !t.disabled && t.kind === 'button'); if (b.length) { const t = this.pick(b); await this.moveIn(t, 0.7); await sleep(600 + this.R() * 1800); await this.moveTo(this.x + (this.R() - 0.5) * 80, this.y + (this.R() - 0.5) * 60, 0.5); await sleep(400 + this.R() * 900); await this.moveIn(t, 0.8); await this.click(); await sleep(500 + this.R() * 1200); } }
    }
  }
  async frustrated(ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const ts = await this.targets(), r = this.R();
      if (r < 0.35 && ts.length) { const d = ts.filter(t => t.disabled || t.kind === 'dead'); await this.moveIn(d.length ? this.pick(d) : this.pick(ts)); for (let i = 0; i < 3 + this.R() * 5; i++) { await this.click(); await sleep(70 + this.R() * 180); } }
      else if (r < 0.65) { const cx = this.x, cy = this.y, amp = 40 + this.R() * 110, hz = 3.5 + this.R() * 3.5, dur = 600 + this.R() * 1400, t0 = Date.now();
        while (Date.now() - t0 < dur) { const u = (Date.now() - t0) / 1000; await this.page.mouse.move(cx + amp * Math.sin(2 * Math.PI * hz * u), cy + (this.R() - 0.5) * amp * 0.3); await sleep(1000 / this.p.hz); } }
      else if (r < 0.85) { const f = ts.filter(t => t.kind === 'field' && !t.disabled); if (f.length) { await this.moveIn(this.pick(f)); await this.click(); await this.type(4, 0.3); try { await this.page.keyboard.press('Enter'); await sleep(500); await this.page.keyboard.press('Enter'); } catch { } } }
      else if (ts.length) { const t = this.pick(ts); await this.moveTo(t.x - 18, t.y + t.h + 14); for (let i = 0; i < 3; i++) { await this.click(); await sleep(120 + this.R() * 200); } }
      await sleep(200 + this.R() * 700);
    }
  }
  async blocked(ms) {
    const end = Date.now() + ms;
    let ts = await this.targets();
    const locked = ts.filter(t => t.disabled); const tgt = locked.length ? this.pick(locked) : (ts.filter(t => t.kind === 'dead')[0] || ts[0]);
    while (Date.now() < end && tgt) {
      await this.moveIn(tgt); await sleep(200 + this.R() * 600);
      for (let i = 0; i < 1 + Math.floor(this.R() * 2); i++) { await this.click(); await sleep(300 + this.R() * 900); }
      ts = await this.targets(); const r = this.R();
      if (r < 0.4 && ts.length) { await this.moveIn(this.pick(ts), 0.8); await sleep(500 + this.R() * 1500); }
      else if (r < 0.7) { for (let i = 0; i < 3; i++) { await this.wheel((this.R() < 0.5 ? 1 : -1) * 100); await sleep(300 + this.R() * 500); } }
      else await this.fidget(1000 + this.R() * 2500);
    }
  }
  async confused(ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const ts = await this.targets(); if (!ts.length) { await sleep(500); continue; }
      const t = this.pick(ts), cx = t.x + t.w / 2, cy = t.y + t.h / 2, r = this.R();
      if (r < 0.4) { await this.moveTo(cx + 40, cy, 0.6); const rad = 20 + this.R() * 45, per = 800 + this.R() * 800, loops = 1.3 + this.R() * 1.7, t0 = Date.now(), dir = this.R() < 0.5 ? 1 : -1;
        while (Date.now() - t0 < loops * per) { const a = dir * 2 * Math.PI * (Date.now() - t0) / per; this.x = cx + rad * Math.cos(a); this.y = cy + rad * 0.8 * Math.sin(a); await this.page.mouse.move(this.x, this.y); await sleep(1000 / this.p.hz); } }
      else if (r < 0.75) { for (let i = 0; i < 3 + this.R() * 3; i++) { await this.moveTo(cx + (this.R() - 0.5) * t.w, cy + (this.R() - 0.5) * 40, 0.5); await sleep(250 + this.R() * 600); } }
      else { const sx = this.x, sy = this.y; await this.moveTo(sx + (cx - sx) * 0.6, sy + (cy - sy) * 0.6, 0.5); await sleep(400 + this.R() * 700); await this.moveTo(sx + (this.R() - 0.5) * 60, sy + (this.R() - 0.5) * 60, 0.6); }
      await sleep(200 + this.R() * 700);
    }
  }
  async lost(ms) {
    const end = Date.now() + ms, seen = [];
    while (Date.now() < end) {
      const ts = await this.targets(), r = this.R();
      const navs = ts.filter(t => t.nav && t.kind !== 'extlink'), links = ts.filter(t => t.kind === 'link' || t.kind === 'button');
      if (r < 0.22 && links.length) { const t = seen.length > 1 && this.R() < 0.5 ? this.pick(seen) : this.pick(navs.length ? navs : links); seen.push(t); await this.moveIn(t); await this.click(); await sleep(900 + this.R() * 1500); for (let i = 0; i < 2 + this.R() * 3; i++) { await this.wheel(120); await sleep(250 + this.R() * 400); } }
      else if (r < 0.4 && (navs.length || links.length)) { const pool = navs.length ? navs : links; for (let i = 0, n = 2 + Math.floor(this.R() * 4); i < n; i++) { await this.moveIn(this.pick(pool), 0.6); await sleep(300 + this.R() * 900); } }
      else if (r < 0.5) { try { await this.page.goBack({ timeout: 5000, waitUntil: 'domcontentloaded' }); } catch { } await sleep(800 + this.R() * 1200); }
      else if (r < 0.7) { for (let i = 0; i < 4 + this.R() * 5; i++) { await this.wheel((this.R() < 0.55 ? 1 : -1) * (90 + this.R() * 100)); await sleep(150 + this.R() * 400); } }
      else if (r < 0.78) { try { await this.page.keyboard.down('Control'); await this.page.keyboard.press('f'); await this.page.keyboard.up('Control'); } catch { } await sleep(800 + this.R() * 1500); try { await this.page.keyboard.press('Escape'); } catch { } }
      else if (ts.length) { await this.moveIn(this.pick(ts.slice(0, 6)), 1); await sleep(400 + this.R() * 900); }
      await sleep(200 + this.R() * 500);
    }
  }
  async waiting(ms) {
    const ts = await this.targets(), b = this.safe(ts).filter(t => t.kind === 'button' && !t.disabled), t = b.length ? this.pick(b) : this.pick(ts);
    if (t) { await this.moveIn(t); await this.click(); }
    const end = Date.now() + ms;
    while (Date.now() < end) { await this.fidget(1500 + this.R() * 2500); if (this.R() < 0.25 && t) { await this.moveIn(t); await this.click(); } }
  }
  async episode(cls) {
    const dur = { blocked: [12, 25], lost: [15, 25], confused: [8, 18], waiting: [6, 14], frustrated: [6, 15] }[cls];
    const ms = (dur[0] + this.R() * (dur[1] - dur[0])) * 1000, t0 = Date.now();
    await this[cls](ms);
    this.segs.push({ cls, t0, t1: Date.now() });
  }
}

async function runSession(browser, site, si, ai, seconds) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: W, height: H });
  const events = [];
  await page.exposeFunction('__mmEmit', b => { for (const e of b) events.push(e); });
  await page.evaluateOnNewDocument(BUNDLE + ';' + BOOT);
  page.on('dialog', d => d.dismiss().catch(() => { }));
  page.on('popup', p => p.close().catch(() => { }));
  const persona = AGENTS[ai], ag = new Agent(page, persona, 9001 + si * 31 + ai * 7);
  const start = Date.now(); let error = null;
  try {
    await page.goto(site, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await sleep(1500);
    const eps = [EPISODES[(ai * 2 + si) % 5], EPISODES[(ai * 2 + 1 + si) % 5]];
    await ag.calm(12000 + ag.R() * 6000);
    for (const e of eps) { await ag.episode(e); await ag.calm(12000 + ag.R() * 8000); }
    while (Date.now() - start < seconds * 1000) await ag.calm(4000);
    await sleep(600);
  } catch (e) { error = String(e.message || e).slice(0, 200); }
  await ctx.close().catch(() => { });
  return { site, si, agent: persona.name, ai, start, end: Date.now(), segs: ag.segs, events: events.sort((a, b) => a.t - b.t), error };
}

if (process.argv[1].endsWith('agents.mjs')) {
  const par = +process.argv[2] || 5, secs = +process.argv[3] || 75;
  const only = process.argv[4] ? process.argv[4].split(',').map(Number) : null;
  fs.mkdirSync((process.env.OUT || 'bench/runs'), { recursive: true });
  const jobs = [];
  for (let ai = 0; ai < AGENTS.length; ai++) for (let si = 0; si < SITES.length; si++) if (!only || only.includes(si)) jobs.push([si, ai]);
  if (process.env.REVERSE) jobs.reverse();
  let next = 0, done = 0;
  const browsers = await Promise.all(Array.from({ length: par }, () => puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'] })));
  await Promise.all(browsers.map(async b => {
    while (next < jobs.length) {
      const [si, ai] = jobs[next++];
      const f = `${process.env.OUT || "bench/runs"}/s${String(si).padStart(2, '0')}_${AGENTS[ai].name}.json`;
      if (fs.existsSync(f) || fs.existsSync(f + '.lock')) { done++; continue; }
      fs.writeFileSync(f + '.lock', '');
      const r = await runSession(b, SITES[si], si, ai, secs);
      fs.writeFileSync(f, JSON.stringify(r)); fs.rmSync(f + '.lock', { force: true });
      done++;
      console.log(`${done}/${jobs.length} ${new URL(SITES[si]).host} ${AGENTS[ai].name} events=${r.events.length} segs=${r.segs.map(s => s.cls).join('+')} ${r.error ? 'ERR ' + r.error : ''}`);
    }
    await b.close();
  }));
}
