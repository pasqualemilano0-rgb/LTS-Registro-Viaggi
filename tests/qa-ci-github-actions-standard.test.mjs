/**
 * CI contract: PR validation must be reproducible without Supabase QA,
 * Cloudflare LTS TEST, credentials, or production writes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const continuity=read('.github/workflows/ci-continuity-candidate.yml');
const release=read('.github/workflows/qa-company-report-release.yml');

test('continuity CI has no mandatory QA, LTS TEST, or live endpoint smoke',()=>{
 for(const forbidden of [
  'qa-payroll-secure-live-smoke.mjs',
  'qa-report-production-http-smoke.mjs',
  'qa-admin-records-live.test.mjs'
 ]) assert.doesNotMatch(continuity,new RegExp(forbidden.replaceAll('.','\\.')));
 assert.match(continuity,/node --test tests\/\*\.test\.mjs/);
});

test('required regression surface is covered by the five standard CI jobs',()=>{
 for(const expected of [
  'webapp-regression','booking-auth-transport','snapshot-publisher-contract',
  'cloudflare-publisher-contract','browser-report-parity',
  'qa-register-browser.mjs','qa-offline-worker-browser.mjs',
  'qa-offline-store-browser.mjs','qa-store-cas-browser.mjs',
  'LTS_BROWSER_ENGINE=webkit','qa-porti-cloudflare-direct-publisher.test.mjs',
  'qa-porti-github-app-auth.test.mjs','test_*.py'
 ]) assert.ok(continuity.includes(expected),expected+' must remain in continuity CI');
});

test('manual release workflow is offline-only for protected document checks',()=>{
 assert.match(release,/offline-security-contract/);
 assert.match(release,/qa-payroll-isolation-synthetic\.test\.mjs/);
 assert.doesNotMatch(release,/run: node tests\/qa-report-production-http-smoke\.mjs/);
 assert.doesNotMatch(release,/run: node --test tests\/qa-admin-records-live\.test\.mjs/);
});

test('Actions and browser image are immutably pinned',()=>{
 for(const source of [continuity,release]){
  for(const match of source.matchAll(/^\s*- uses: ([^\s]+)$/gm))
   assert.match(match[1],/@[0-9a-f]{40}$/,'immutable action reference: '+match[1]);
 }
 assert.match(continuity,/mcr\.microsoft\.com\/playwright:v1\.56\.1-noble@sha256:[0-9a-f]{64}/);
});
