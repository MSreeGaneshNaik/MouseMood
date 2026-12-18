// node --test test/   (Node 22.18+ runs .ts directly)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadModel, predict } from '../src/runtime.ts';
import { FeatureEngine, NF } from '../src/features.ts';
import { fastRules } from '../src/rules.ts';

test('compact model decodes to the same predictions as the full model', () => {
  const small = loadModel(fs.readFileSync(new URL('../model/mood.min.json', import.meta.url), 'utf8'));
  const full = loadModel(fs.readFileSync(new URL('../model/mood.json', import.meta.url), 'utf8'));
  assert.equal(small.trees.length, full.trees.length);
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 50; k++) {
    const x = Float64Array.from({ length: NF }, () => rnd() * 200);
    const a = predict(small, x), b = predict(full, x);
    for (let i = 0; i < a.length; i++) assert.ok(Math.abs(a[i] - b[i]) < 5e-3, `class ${i}: ${a[i]} vs ${b[i]}`);   // leaves are stored x1000 in the compact form
    assert.equal(a.indexOf(Math.max(...a)), b.indexOf(Math.max(...b)));
    assert.ok(Math.abs(a.reduce((s, v) => s + v, 0) - 1) < 1e-9);
  }
});

test("loading a model twice does not change the caller's JSON", () => {
  const json = JSON.parse(fs.readFileSync(new URL('../model/mood.min.json', import.meta.url), 'utf8'));
  const before = JSON.stringify(json); loadModel(json); loadModel(json);
  assert.equal(JSON.stringify(json), before);
});

const presses = (pts: [number, number, number][]) => { const e = new FeatureEngine(); for (const [t, x, y] of pts) e.push({ type: 'press', t, x, y, k: 'ok', near: false }); return e; };

test('three quick presses on one spot read as frustrated', () => {
  const r = fastRules(presses([[1000, 100, 100], [1200, 104, 98], [1400, 101, 103]]), 1500);
  assert.equal(r?.mood, 'frustrated');
});

test('three presses far apart are not a rage press', () => {
  assert.equal(fastRules(presses([[1000, 100, 100], [1200, 400, 300], [1400, 700, 100]]), 1500), null);
});

test('a press on a disabled control reads as frustrated', () => {
  const e = new FeatureEngine(); e.push({ type: 'press', t: 1000, x: 5, y: 5, k: 'disabled', near: false });
  assert.match(fastRules(e, 1200)?.reason ?? '', /disabled/);
});
