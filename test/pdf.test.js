const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const pdf = require('../src/pdf.cjs');
const {Store} = require('../src/store.cjs');
const service = require('../src/service.cjs');
const analytics = require('../src/analytics.cjs');

// Synthetic page in the same shape pdf.extract() produces (columns right-aligned at 394 / 451 / 519).
const it = (str, x, y, w = str.length * 5) => ({str, x, y, w});
const money = (v, edge, y) => it(v, edge - v.length * 5, y, v.length * 5);
const tablePage = () => ({items: [
  it('Account No', 200, 20), it('11112222', 200, 30), it('00-00-00', 260, 30),
  it('Date', 60, 100), it('Description', 111, 100), it('Paid In(£)', 358, 100, 36), it('Withdrawn(£)', 398, 100, 53), it('Balance(£)', 478, 100, 41),
  it('22 SEP 2026', 58, 120), it('BROUGHT FORWARD', 111, 120), money('117.38', 519, 120),
  it('Card Transaction 3153 21SEP26 CD NEW BEACH SHOP', 111, 132), it('ROMNEY MARSH GB', 111, 142), money('3.40', 451, 142), money('113.98', 519, 142),
  it('24 SEP', 58, 156), it('OnLine Transaction From A/C 22223333 Bills/Invoices Via', 111, 156), it('Mobile Xfer', 111, 166), money('100.00', 394, 166), money('213.98', 519, 166),
  it('01 OCT', 58, 180), it('Direct Debit VIRGIN MEDIA PYMTS', 111, 180), money('47.00', 451, 180), money('166.98', 519, 180),
  it('National Westminster Bank Plc. Registered', 50, 800)
]});

test('table statements: columns, sign from running balance, multi-line rows, carried dates', () => {
  const r = pdf.parsePages([tablePage()]);
  assert.equal(r.key, 'pdf:11112222');
  assert.deepEqual(r.rows.map(x => [x.date, x.amount]), [['2026-09-21', -340], ['2026-09-24', 10000], ['2026-10-01', -4700]].map(([d, a]) => [d === '2026-09-21' ? '2026-09-22' : d, a]));
  assert.equal(r.rows[0].merchant, 'NEW BEACH SHOP ROMNEY MARSH');
  assert.equal(r.rows[1].description, 'Transfer from account 22223333');
  assert.deepEqual(r.anchor, {date: '2026-10-01', balance: 16698});
});

test('year rolls over across December', () => {
  const page = {items: [it('Date', 60, 100), it('Description', 111, 100), it('Paid In(£)', 358, 100, 36), it('Withdrawn(£)', 398, 100, 53), it('Balance(£)', 478, 100, 41),
    it('20 DEC 2026', 58, 120), it('BROUGHT FORWARD', 111, 120), money('100.00', 519, 120),
    it('28 DEC', 58, 132), it('SHOP', 111, 132), money('10.00', 451, 132), money('90.00', 519, 132),
    it('03 JAN', 58, 144), it('PAY', 111, 144), money('50.00', 394, 144), money('140.00', 519, 144)]};
  assert.deepEqual(pdf.parsePages([page]).rows.map(x => x.date), ['2026-12-28', '2027-01-03']);
});

test('credit card statements: purchases negative, payments positive, closing balance owed', () => {
  const page = {items: [it('MasterCard Number', 380, 20), it('5555 5555 5555 4444', 500, 20), it('Summary', 380, 40), it('13 August 2026', 480, 40),
    it('New Balance', 380, 60), it('£44.12', 520, 60),
    it('07 AUG 07 AUG', 80, 246), it('DIRECT DEBIT PAYMENT', 210, 246), it('132.66', 535, 246, 27), it('-', 565, 246, 3),
    it('28 JUL 29 JUL', 82, 324), it('58294223', 153, 324), it('Spotify P450E6717E', 210, 324), money('21.99', 562, 324), 
    it('02 AUG 03 AUG', 82, 340), it('AMAZON* PD9DL0PE5', 210, 340), money('22.13', 562, 340)]};
  const r = pdf.parsePages([page]);
  assert.equal(r.key, 'pdf:card:4444');
  assert.deepEqual(r.rows.map(x => x.amount), [13266, -2199, -2213]);
  assert.deepEqual(r.anchor, {date: '2026-08-13', balance: -4412});
});

test('importing statements out of order keeps the balance from the newest one', () => {
  const s = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'sft-')));
  const a = s.data.accounts.find(x => x.name.includes('NatWest Current')).id;
  const mk = (rows, anchor) => ({format: 'bank', source: 'pdf', signed: true, rows, errors: [], anchor});
  const newer = mk([{date: '2026-11-02', amount: -1000, description: 'B', balanceAfter: 4000}], {date: '2026-11-02', balance: 4000});
  const older = mk([{date: '2026-10-02', amount: -500, description: 'A', balanceAfter: 5000}], {date: '2026-10-02', balance: 5000});
  service.importParsed(s, a, newer, 'k', 'n.pdf');
  service.importParsed(s, a, older, 'k', 'o.pdf');
  assert.equal(analytics.balances(s.data)[a].total, 4000);
  service.importParsed(s, a, older, 'k', 'o.pdf'); // re-import is a no-op
  assert.equal(s.data.transactions.length, 2);
});

test('real statements in FINANCE_SAMPLES parse and their balances chain (skipped when unset)', async t => {
  const dir = process.env.FINANCE_SAMPLES;
  if (!dir) return t.skip('set FINANCE_SAMPLES to a folder of PDFs');
  for (const f of fs.readdirSync(dir).filter(x => /\.pdf$/i.test(x))) {
    const r = await pdf.parsePDF(fs.readFileSync(path.join(dir, f)));
    assert.ok(r.rows.length, f);
    assert.equal(r.errors.length, 0, f);
  }
});
