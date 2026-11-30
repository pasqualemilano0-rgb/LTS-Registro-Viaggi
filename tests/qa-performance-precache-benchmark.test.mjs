import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';

// Deterministic offline benchmark: equal-latency fetch waves, not device timings.
// Run: node --test tests/qa-performance-precache-benchmark.test.mjs
const root = fileURLToPath(new URL('../', import.meta.url));
const baseline = '882fb1a537400662f9d47bc134469b8e78f287ec';
const previous = execFileSync('git', ['show', baseline + ':sw.js'], { cwd: root, encoding: 'utf8' });
const candidate = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');

async function trial(source, fault = '') {
  const match = source.match(/const CORE = \[([\s\S]*?)\];/);
  assert.ok(match);
  const core = [...match[1].matchAll(/"([^"]+)"/g)].map(x => x[1]);
  assert.ok(core.length > 30);
  const start = source.indexOf("self.addEventListener('install'");
  const end = source.indexOf("self.addEventListener('activate'");
  assert.ok(start >= 0 && end > start);
  let started = 0, stored = 0, activated = 0, peak = 0, waves = 0;
  let done = false, error = false, pending = [];
  const self = {
    addEventListener(name, fn) {
      assert.equal(name, 'install');
      fn({ waitUntil(p) { p.then(() => { done = true; }, () => { error = true; done = true; }); } });
    },
    async skipWaiting() { activated++; }
  };
  const caches = { async open() { return { async put(url) {
    if (fault === 'put' && url === core[0]) throw Error('synthetic cache write failure');
    stored++;
  } }; } };
  const fetch = (url, options) => {
    assert.equal(options.cache, 'reload');
    assert.equal(options.credentials, 'same-origin');
    started++;
    return new Promise(resolve => {
      pending.push(() => resolve({
        ok: !(fault === 'http' && url === core[0]),
        redirected: fault === 'redirect' && url === core[0]
      }));
      peak = Math.max(peak, pending.length);
    });
  };
  runInNewContext(source.slice(start, end), { self, caches, fetch, CORE: core, CACHE: 'benchmark' });
  for (let i = 0; i < 1000 && !done; i++) {
    // Drain promise continuations before releasing the next equal-latency wave.
    for (let j = 0; j < 20; j++) await Promise.resolve();
    if (pending.length) {
      const batch = pending;
      pending = [];
      waves++;
      for (const release of batch) release();
    }
  }
  assert.ok(done, 'install did not settle');
  return { assets: core.length, started, stored, activated, peak, waves, error };
}

test('precache comparative benchmark: five deterministic repetitions per version', async t => {
  for (let i = 0; i < 5; i++) {
    const before = await trial(previous);
    const after = await trial(candidate);
    assert.deepEqual(before, { assets: 74, started: 74, stored: 74, activated: 1, peak: 1, waves: 74, error: false });
    assert.equal(after.started, after.assets);
    assert.equal(after.stored, after.assets);
    assert.equal(after.activated, 1);
    assert.equal(after.error, false);
    assert.equal(after.peak, 4);
    assert.equal(after.waves, Math.ceil(after.assets / 4));
    assert.ok(after.waves < before.waves);
    if (i === 0) t.diagnostic(JSON.stringify({ baseline, before, after, unit: 'synthetic fetch waves; not milliseconds' }));
  }
});

test('both versions refuse activation after HTTP, redirect or cache-write errors', async () => {
  for (const fault of ['http', 'redirect', 'put']) {
    for (const [source, expected] of [[previous, 1], [candidate, 4]]) {
      const result = await trial(source, fault);
      assert.equal(result.error, true);
      assert.equal(result.activated, 0);
      assert.equal(result.started, expected);
      assert.equal(result.stored, expected - 1);
    }
  }
});
