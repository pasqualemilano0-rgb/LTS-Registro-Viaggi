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
  assert.ok(csv.includes(`"'+39`));
});
const PHONE = '+39 081 1234567';
const one = (over) => exportCustomerCsv({ customers: [{ id: '1', name: 'A', vat: '', city: '', address: '', phone: '', ...over }] }).split('\r\n')[1].split(';');
test('the TELEFONO column is also neutralised without losing the number on import', () => {
  assert.equal(one({ phone: PHONE })[4], `"\'${PHONE}"`);
  assert.equal(parseCustomerCsv(exportCustomerCsv(state("A")))[0].phone, PHONE);
  for (const column of ['name', 'vat', 'city', 'address'])
    assert.ok(one({ [column]: PHONE })[['name', 'vat', 'city', 'address'].indexOf(column)].startsWith(`"'+39`), column);
  assert.equal(one({ phone: '=1+1' })[4], `"'=1+1"`);
  assert.equal(one({ phone: '+1+1' })[4], `"'+1+1"`);
  assert.equal(one({ phone: "+39|cmd" })[4], `"'+39|cmd"`);
});
test('control characters and DDE payloads are neutralised in all five columns', () => {
  for (const bad of ["=cmd|' /C calc'!A0", '\tx', '\rx', '=HYPERLINK("http://x","y")', '@SUM(1)', '-2+3']) {
    const cells = one({ name: bad, vat: bad, city: bad, address: bad, phone: bad });
    assert.ok(cells.every(cell => cell.startsWith(`"'`)), JSON.stringify(bad));
  }
  assert.throws(() => parseCustomerCsv('"CLIENTE";"PARTITA IVA";"CITTÀ";"INDIRIZZO";"TELEFONO"\r\n"A\u0001";"";"";"";""\r\n'), /non validi/);
});
test('roundtrip loses no data in any column, including apostrophes before formula characters', () => {
  const values = ["'=A", "''=A", "'+A", "'-A", "'@A", "'A", "A'", "D'ALTERIO", '=A', '+A'];
  const customers = values.map((name, i) => ({ id: String(i), name, vat: name, city: name, address: name, phone: i % 2 ? PHONE : "'+39 081" }));
  const csv = exportCustomerCsv({ customers });
  const rows = parseCustomerCsv(csv);
  const key = r => r.name + '|' + r.phone;
  assert.deepEqual(rows.map(key).sort(), customers.map(c => c.name.toUpperCase() + '|' + c.phone).sort());
  assert.ok(rows.every(r => r.vat === r.name && r.city === r.name && r.address === r.name));
  const again = exportCustomerCsv({ customers: rows.map((r, i) => ({ id: String(i), ...r })) });
  assert.equal(again, csv);
});
test('format preserved: five columns on export, legacy four-column files still import', () => {
  assert.equal(exportCustomerCsv({ customers: [] }).split('\r\n')[0].split(';').length, 5);
  const legacy = parseCustomerCsv('"CLIENTE";"PARTITA IVA";"CITTÀ";"INDIRIZZO"\r\n"\'=Z";"";"";""\r\n');
  assert.deepEqual([legacy[0].name, legacy[0].phone], ['=Z', '']);
});

test('neutralises full-width, line-feed and whitespace-prefixed formula-like fields', () => {
  for (const value of ['＝1+1', '＋12', '－3', '＠A', '\n=1+1', '  =1+1', "'  =A", '\tA', '\rA']) {
    const csv = exportCustomerCsv({customers:[{id:'1',name:'A',vat:value,city:value,address:value,phone:value}]});
    const escaped = '"' + "'" + value.replace(/"/gu, '""') + '"';
    assert.ok(csv.includes(escaped), JSON.stringify(value));
    const actual = parseCustomerCsv(csv)[0];
    const expected = value.trim().toUpperCase().replace(/\s+/g,' ');
    assert.equal(actual.vat, expected);
    assert.equal(actual.city, expected);
    assert.equal(actual.address, expected);
  }
});

test('phone-like arithmetic and ordinary international phone numbers remain text and roundtrip', () => {
  for (const phone of ['+12-3','+12/3','+39 081 1234567','+390811234567']) {
    const csv = exportCustomerCsv({customers:[{id:'1',name:'A',vat:'',city:'',address:'',phone}]});
    assert.ok(csv.includes('"' + "'" + phone + '"'));
    assert.equal(parseCustomerCsv(csv)[0].phone,phone);
  }
});
