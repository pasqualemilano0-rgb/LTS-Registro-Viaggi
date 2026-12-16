import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCustomerCsv,exportCustomerCsv} from '../shared/customer-csv.mjs';

const state = name => ({customers:[{id:'1',name,vat:'',city:'NAPOLI',address:'VIA ROMA 1',phone:'+39 081 1234567'}]});
for (const name of ['=1+1', '+1+1', '-1+1', '@SUM(1)']) test('export keeps text cell for ' + name, () => {
  const csv = exportCustomerCsv(state(name));
  assert.ok(csv.includes(`"'${name}"`));
  assert.equal(parseCustomerCsv(csv)[0].name, name);
});
test('ordinary values are unchanged', () => {
  const csv = exportCustomerCsv(state("D'ALTERIO GROUP"));
  assert.ok(csv.includes(`"D'ALTERIO GROUP"`));
  assert.ok(!csv.includes(`"'+39`));
});
