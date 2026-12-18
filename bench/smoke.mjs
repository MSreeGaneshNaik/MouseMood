import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const p = await b.newPage(); await p.setViewport({ width: 1440, height: 900 });
const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type()==='error' && errs.push(m.text()));
await p.goto('file:///home/user/mouse-mood/demo/index.html');
const sleep = ms => new Promise(r => setTimeout(r, ms));
// calm moves
for (let i = 0; i < 20; i++) { await p.mouse.move(300 + i * 20, 300 + (i % 3) * 10, { steps: 8 }); await sleep(120); }
await sleep(1500);
console.log('calm:', await p.evaluate(() => { const r = document.querySelector('#mood').textContent; return r + ' / ' + document.querySelector('#reason').textContent; }));
const box = await (await p.$('#pay')).boundingBox();
await p.mouse.move(box.x + 50, box.y + 20, { steps: 15 });
for (let i = 0; i < 4; i++) { await p.mouse.click(box.x + 50, box.y + 20); await sleep(150); }
await sleep(300);
console.log('rage on locked Pay:', await p.evaluate(() => [document.querySelector('#mood').textContent, document.querySelector('#reason').textContent, document.querySelector('#hint').textContent]));
await p.screenshot({ path: '/tmp/demo.jpg', type: 'jpeg', quality: 70 });
console.log('errors', errs);
await b.close();
