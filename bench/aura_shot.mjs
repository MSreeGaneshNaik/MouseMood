import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const p = await b.newPage(); await p.setViewport({ width: 1200, height: 800 });
const errs=[]; p.on('pageerror', e => errs.push(e.message));
await p.goto('file:///home/user/mouse-mood/demo/index.html');
await p.addScriptTag({ path: '/home/user/mouse-mood/dist/mouse-mood-hud.js' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
for (let i = 0; i < 10; i++) { await p.mouse.move(300 + i * 30, 300, { steps: 6 }); await sleep(100); }
await p.screenshot({ path: '/tmp/aura_calm.jpg', type: 'jpeg', clip:{x:200,y:220,width:500,height:200} });
const box = await (await p.$('#pay')).boundingBox();
await p.mouse.move(box.x + 50, box.y + 20, { steps: 15 });
for (let i = 0; i < 5; i++) { await p.mouse.click(box.x + 50, box.y + 20); await sleep(120); }
await sleep(400);
await p.screenshot({ path: '/tmp/aura_frus.jpg', type: 'jpeg', clip:{x:box.x-100,y:box.y-80,width:300,height:200} });
// circling for confused
const cx=600,cy=400; for (let u=0;u<60;u++){const a=u/10*Math.PI; await p.mouse.move(cx+40*Math.cos(a),cy+30*Math.sin(a)); await sleep(30);} await sleep(300);
await p.screenshot({ path: '/tmp/aura_conf.jpg', type: 'jpeg', clip:{x:cx-150,y:cy-100,width:300,height:200} });
console.log(errs);
await b.close();
