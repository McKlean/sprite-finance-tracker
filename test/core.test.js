const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {Store, emptyData, seedAccounts} = require('../src/store.cjs');
const importers = require('../src/importers.cjs');
const analytics = require('../src/analytics.cjs');
const service = require('../src/service.cjs');
const sync = require('../src/sync.cjs');

const tmp = () => new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'sft-')));
const acct = (s, name) => s.data.accounts.find(a => a.name.includes(name));

test('money and date parsing', () => {
  assert.equal(importers.parseMoney('£1,234.56'), 123456);
  assert.equal(importers.parseMoney('(12.30)'), -1230);
  assert.equal(importers.parseMoney('-0.07'), -7);
  assert.deepEqual(importers.parseDate('31/12/2025'), {date: '2025-12-31', time: ''});
  assert.equal(importers.parseDate('2025-02-30'), null);
  assert.equal(importers.parseDate('05 Mar 2025').date, '2025-03-05');
  assert.equal(importers.parseDate('15/03/2025 09:41:02').time, '09:41');
});

test('csv handles quotes and newlines', () => {
  const rows = importers.parseCSV('a,b\n"x, y","he said ""hi"""\n"multi\nline",2\n');
  assert.deepEqual(rows[1], ['x, y', 'he said "hi"']);
  assert.equal(rows[2][0], 'multi\nline');
});

const natwest = 'Date,Type,Description,Value,Balance,Account Name,Account Number\n03/03/2025,POS,"TESCO STORES 1234",-45.20,954.80,X,1\n01/03/2025,BAC,"ACME LTD SALARY",1000.00,1000.00,X,1\n';
const santander = 'Date,Description,Money in,Money out,Balance\n02/03/2025,CARD PAYMENT TO NETFLIX ON 02-03-2025,,10.99,500.00\n';
const monzo = 'Transaction ID,Date,Time,Type,Name,Emoji,Category,Amount,Currency,Local amount,Local currency,Notes and #tags,Address,Receipt,Description,Category split,Money Out,Money In\ntx_1,04/03/2025,10:00:00,Pot transfer,Holiday Fund,,Savings,-50.00,GBP,-50.00,GBP,,,,,,-50.00,\ntx_2,05/03/2025,12:00:00,Card payment,Greggs,,Eating out,-3.50,GBP,-3.50,GBP,#lunch,,,,,-3.50,\n';

test('detects bank formats', () => {
  assert.equal(importers.parseFile(natwest).format, 'bank');
  assert.equal(importers.parseFile(monzo).format, 'monzo');
  const s = importers.parseFile(santander);
  assert.equal(s.rows[0].amount, -1099);
  assert.equal(s.rows[0].description, 'NETFLIX');
});

test('importing is idempotent and sets balance from the bank', () => {
  const s = tmp();
  const nw = acct(s, 'NatWest Current').id;
  const r1 = service.importCSV(s, nw, natwest);
  assert.equal(r1.added, 2);
  assert.equal(r1.balanceSet, 95480);
  const r2 = service.importCSV(s, nw, natwest);
  assert.equal(r2.added, 0); assert.equal(r2.skipped, 2);
  assert.equal(analytics.balances(s.data)[nw].total, 95480);
});

test('monzo pot transfers create a pot and are not spending', () => {
  const s = tmp();
  const mz = acct(s, 'Monzo').id;
  service.importCSV(s, mz, monzo);
  const pot = s.data.accounts.find(a => a.type === 'pot');
  assert.equal(pot.name, 'Holiday Fund');
  assert.equal(analytics.balances(s.data)[pot.id].total, 5000);
  const sum = analytics.summarise(s.data, '2025-03-01', '2025-03-31');
  assert.equal(sum.spending, 350);
  assert.equal(sum.saved, 5000);
});

test('transfers between accounts are paired and excluded from income/spend', () => {
  const s = tmp();
  const a = acct(s, 'Santander').id, b = acct(s, 'NatWest Savings').id;
  s.addTransaction({accountId: a, date: '2025-03-01', amount: 200000, description: 'ACME SALARY'});
  s.addTransaction({accountId: a, date: '2025-03-02', amount: -30000, description: 'To savings'});
  s.addTransaction({accountId: b, date: '2025-03-03', amount: 30000, description: 'From Santander'});
  s.addTransaction({accountId: a, date: '2025-03-05', amount: -2500, description: 'TESCO'});
  analytics.applyCategories(s.data);
  assert.equal(analytics.detectTransfers(s.data), 1);
  const sum = analytics.summarise(s.data, '2025-03-01', '2025-03-31');
  assert.equal(sum.income, 200000);
  assert.equal(sum.spending, 2500);
  assert.equal(sum.saved, 30000);
  assert.equal(sum.leftOver, 200000 - 2500 - 30000);
});

test('refunds reduce category spending; loan payments count as debt', () => {
  const s = tmp();
  const a = acct(s, 'Santander').id, loan = acct(s, 'Loan').id;
  s.upsertAccount({id: loan, openingBalance: -100000});
  s.addTransaction({accountId: a, date: '2025-03-02', amount: -5000, description: 'AMAZON'});
  s.addTransaction({accountId: a, date: '2025-03-03', amount: 1500, description: 'AMAZON refund', category: 'shopping', manualCategory: true});
  s.addTransaction({accountId: a, date: '2025-03-04', amount: -20000, description: 'Loan payment'});
  s.addTransaction({accountId: loan, date: '2025-03-04', amount: 20000, description: 'Payment'});
  analytics.applyCategories(s.data); analytics.detectTransfers(s.data);
  const sum = analytics.summarise(s.data, '2025-03-01', '2025-03-31');
  assert.equal(sum.byCategory.shopping, 3500);
  assert.equal(sum.debt, 20000);
  assert.equal(analytics.balances(s.data)[loan].total, -80000);
});

test('period ranges respect payday start', () => {
  assert.deepEqual(analytics.periodRange('2025-03', 1), {from: '2025-03-01', to: '2025-03-31'});
  assert.deepEqual(analytics.periodRange('2025-12', 25), {from: '2025-12-25', to: '2026-01-24'});
  assert.equal(analytics.periodOf('2026-01-10', 25), '2025-12');
  assert.equal(analytics.periodOf('2026-01-26', 25), '2026-01');
});

test('recurring detection finds monthly subscriptions', () => {
  const s = tmp(); const a = acct(s, 'Santander').id;
  for (const m of ['01', '02', '03', '04']) s.addTransaction({accountId: a, date: `2025-${m}-05`, amount: -1099, description: 'NETFLIX.COM'});
  const r = analytics.detectRecurring(s.data);
  assert.equal(r.length, 1); assert.equal(r[0].frequency, 'monthly'); assert.equal(r[0].annual, 1099 * 12);
});

test('loan report projects payoff', () => {
  const s = tmp(); const l = acct(s, 'Loan');
  s.upsertAccount({id: l.id, openingBalance: -120000, loan: {principal: 120000, apr: 0, monthlyPayment: 10000}});
  const rep = analytics.loanReport(s.data)[0];
  assert.equal(rep.monthsLeft, 12); assert.equal(rep.interestLeft, 0);
  s.upsertAccount({id: l.id, loan: {principal: 120000, apr: 12, monthlyPayment: 5}});
  assert.ok(analytics.loanReport(s.data)[0].warning);
});

const t212 = 'Action,Time,ISIN,Ticker,Name,No. of shares,Price / share,Currency (Price / share),Exchange rate,Result,Currency (Result),Total,Currency (Total),ID\nDeposit,2025-01-02 10:00:00,,,,,,,,,,1000.00,GBP,d1\nMarket buy,2025-01-03 10:00:00,US0378331005,AAPL,Apple,2,150.00,USD,1.25,,,240.00,GBP,b1\nMarket sell,2025-02-03 10:00:00,US0378331005,AAPL,Apple,1,200.00,USD,1.25,,,160.00,GBP,s1\nDividend (Ordinary),2025-02-10 10:00:00,US0378331005,AAPL,Apple,1,0.5,USD,,,,0.40,GBP,v1\n';
test('trading 212 holdings, cost basis and cash', () => {
  const s = tmp(); const t = acct(s, 'Trading 212').id;
  const r = service.importCSV(s, t, t212);
  assert.equal(r.trades, 2);
  const h = analytics.holdings(s.data)[0];
  assert.equal(h.quantity, 1); assert.equal(h.cost, 12000); assert.equal(h.realised, 4000);
  s.data.prices.AAPL = {gbp: 180};
  assert.equal(analytics.holdings(s.data)[0].value, 18000);
  // cash = 1000 deposit + 0.40 dividend - 240 buy + 160 sell = 920.40, plus 180 held
  assert.equal(analytics.balances(s.data)[t].total, 92040 + 18000);
  assert.equal(service.importCSV(s, t, t212).trades, 0);
});

const crypto = 'Timestamp (UTC),Transaction Description,Currency,Amount,To Currency,To Amount,Native Currency,Native Amount,Native Amount (in USD),Transaction Kind\n2025-01-05 10:00:00,Buy BTC,GBP,-100,BTC,0.002,GBP,100,125,viban_purchase\n2025-01-06 10:00:00,Reward,CRO,5,,,GBP,1,1.2,referral_card_cashback\n';
test('crypto.com import builds holdings', () => {
  const s = tmp(); const c = acct(s, 'Crypto').id;
  service.importCSV(s, c, crypto);
  const h = analytics.holdings(s.data);
  assert.equal(h.find(x => x.symbol === 'BTC').quantity, 0.002);
  assert.equal(h.find(x => x.symbol === 'BTC').cost, 10000);
  assert.equal(h.find(x => x.symbol === 'CRO').cost, 0);
});

test('trading212 sync normalises both response shapes', () => {
  const legacy = sync.normaliseT212Position({ticker: 'VUSA_EQ', quantity: 2, averagePrice: 50, currentPrice: 60, ppl: 20, currency: 'GBP'});
  assert.equal(legacy.valueGBP, 12000);
  const next = sync.normaliseT212Position({instrument: {ticker: 'AAPL_US_EQ', name: 'Apple', currency: 'USD'}, quantity: 1, walletImpact: {currentValue: 150.5, totalCost: 120}});
  assert.equal(next.valueGBP, 15050); assert.equal(next.costGBP, 12000);
});

test('store persists atomically, restores backups and survives corruption', () => {
  const s = tmp(); const a = acct(s, 'Santander').id;
  s.addTransaction({accountId: a, date: '2025-03-01', amount: 100, description: 'x'});
  s.backup();
  const again = new Store(s.dir);
  assert.equal(again.data.transactions.length, 1);
  fs.writeFileSync(s.file, '{broken');
  fs.rmSync(s.file + '.tmp', {force: true});
  const recovered = new Store(s.dir);
  assert.equal(recovered.data.accounts.length, 7);
  assert.ok(fs.readdirSync(s.backups).some(f => f.startsWith('corrupt-')));
  recovered.restore(recovered.listBackups().find(f => f.startsWith('backup-')));
  assert.equal(recovered.data.transactions.length, 1);
});

test('deleting an account removes its pots and transactions', () => {
  const s = tmp(); const mz = acct(s, 'Monzo').id;
  service.importCSV(s, mz, monzo);
  s.deleteAccount(mz);
  assert.equal(s.data.transactions.length, 0);
  assert.equal(s.data.accounts.some(a => a.type === 'pot'), false);
});

test('built-in category keywords respect word boundaries', () => {
  const s = tmp();
  const cat = description => analytics.categorise(s.data, {merchant: '', description, amount: -100});
  assert.equal(cat('NETFLIX.COM'), 'subscriptions');
  assert.equal(cat('TFL TRAVEL CH'), 'transport');
  assert.equal(cat('CURRENT ACCOUNT FEE'), 'fees');
  assert.equal(cat('SAINSBURYS S/MKTS'), 'groceries');
});

test('credit card: inverted statements, owed balance, card payments are not spending', () => {
  const s = tmp();
  const card = s.upsertAccount({name: 'Barclaycard', type: 'credit', provider: 'other', invertAmounts: true});
  const cur = acct(s, 'Santander').id;
  service.importCSV(s, card.id, 'Date,Description,Amount\n03/03/2025,TESCO STORES,45.20\n04/03/2025,PAYMENT RECEIVED,-100.00\n', 'card.csv');
  const tx = s.data.transactions.filter(t => t.accountId === card.id);
  assert.equal(tx.find(t => /TESCO/.test(t.description)).amount, -4520);
  s.addTransaction({accountId: cur, date: '2025-03-04', amount: -10000, description: 'BARCLAYCARD PAYMENT'});
  analytics.detectTransfers(s.data);
  const sum = analytics.summarise(s.data, '2025-03-01', '2025-03-31');
  assert.equal(sum.spending, 4520);
  assert.equal(analytics.balances(s.data)[card.id].total, 5480);
  assert.equal(analytics.netWorth(s.data).byType.credit, 5480);
});

test('import preview recognises account from format and remembers choices', () => {
  const s = tmp();
  const mz = acct(s, 'Monzo').id, nw = acct(s, 'NatWest Current').id;
  assert.equal(service.previewCSV(s, monzo, 'm.csv').accountId, mz);
  assert.equal(service.previewCSV(s, natwest, 'n.csv').accountId, '');
  service.importCSV(s, nw, natwest, 'n.csv');
  const p = service.previewCSV(s, natwest, 'next-month.csv');
  assert.equal(p.accountId, nw); assert.equal(p.count, 2);
  const other = natwest.replace(/X,1/g, 'Y,2');
  assert.equal(service.previewCSV(s, other, 'other.csv').accountId, '');
});
