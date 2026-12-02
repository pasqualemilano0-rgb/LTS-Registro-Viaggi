import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../app.mjs', import.meta.url), 'utf8');

test('startup shows a loading state before the saved-session server check (no blank page)', () => {
  const start = app.indexOf('async function initialize(){');
  assert.ok(start > 0);
  const body = app.slice(start, app.indexOf('\n}\n', start));
  const loader = body.indexOf('renderStartupLoader();');
  const verify = body.indexOf('store.activateAccountFromSession(');
  assert.ok(loader > 0 && verify > 0 && loader < verify, 'loader must be rendered before awaiting verification');
});

test('startup loader carries no account data and is announced to assistive tech', () => {
  const start = app.indexOf('function renderStartupLoader(){');
  const body = app.slice(start, app.indexOf('\n}\n', start));
  assert.match(body, /root\.replaceChildren\(/);
  assert.match(body, /role:'status'/);
  assert.doesNotMatch(body, /state\.|user\b|accountAccess|name\(\)/);
});
