// Screenshots of the floating readout on real practice sites, for the landing page.
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const HUD = fs.readFileSync('dist/mouse-mood-hud.js', 'utf8');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
async function shot(url, name, act) {
  const p = await b.newPage(); await p.setViewport({ width: 1280, height: 800 });
  await p.evaluateOnNewDocument(HUD);
  await p.goto(url, { waitUntil: 'networkidle2', timeout: 45000 }).catch(() => {});
  await sleep(1500);
  for (let i = 0; i < 25; i++) { await p.mouse.move(300 + i * 18, 300 + Math.sin(i / 3) * 30); await sleep(40); }
  await act(p); await sleep(250);
  await p.screenshot({ path: `assets/${name}.jpg`, type: 'jpeg', quality: 72 });
  console.log(name, await p.evaluate(() => document.querySelector('mouse-mood-hud')?.shadowRoot.querySelector('.mood')?.textContent));
  await p.close();
}
const rage = sel => async p => { const el = await p.$(sel); const bb = el && await el.boundingBox(); if (!bb) return; const x = bb.x + bb.width / 2, y = bb.y + bb.height / 2;
  for (let i = 0; i < 12; i++) { await p.mouse.move(x - 120 + i * 10, y - 40 + i * 3); await sleep(30); }
  for (let i = 0; i < 4; i++) { await p.mouse.click(x, y); await sleep(140); } };
const circle = sel => async p => { const el = await p.$(sel); const bb = el && await el.boundingBox(); if (!bb) return; const cx = bb.x + bb.width / 2, cy = bb.y + bb.height / 2;
  for (let k = 0; k < 140; k++) { const a = k / 40 * 2 * Math.PI; await p.mouse.move(cx + 45 * Math.cos(a), cy + 36 * Math.sin(a)); await sleep(16); } };
const shake = async p => { for (let k = 0; k < 70; k++) { await p.mouse.move(640 + 110 * Math.sin(k / 2), 420 + (k % 3)); await sleep(16); } };
await shot('https://www.saucedemo.com/', 'live-saucedemo', rage('#login-button'));
await shot('https://the-internet.herokuapp.com/dynamic_controls', 'live-the-internet', rage('#input-example input'));
await shot('https://www.selenium.dev/selenium/web/web-form.html', 'live-selenium', rage('input[name="my-disabled"]'));
await shot('https://demo.playwright.dev/todomvc/', 'live-todomvc', circle('h1'));
await shot('https://automationexercise.com/', 'live-automationexercise', shake);
await b.close();
