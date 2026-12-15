// Builds a realistic fake dataset for screenshots/smoke tests. Never touches real data.
const {Store} = require('../src/store.cjs');
const service = require('../src/service.cjs');
const analytics = require('../src/analytics.cjs');
function build(dir) {
  const s = new Store(dir);
  const acc = n => s.data.accounts.find(a => a.name.includes(n));
  const sant = acc('Santander').id, nw = acc('NatWest Current').id, nws = acc('NatWest Savings').id, mz = acc('Monzo').id, loan = acc('Loan');
  s.upsertAccount({id: loan.id, openingBalance: -450000, interestRate: 0, loan: {principal: 600000, apr: 9.9, monthlyPayment: 21000, termMonths: 36}});
  s.upsertAccount({id: nws, interestRate: 4.1});
  const today = new Date(), iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const shops = [['TESCO STORES', -4520], ['SAINSBURYS', -3180], ['GREGGS', -350], ['DELIVEROO', -2240], ['SHELL', -5500], ['AMAZON', -2999], ['NETFLIX.COM', -1099], ['SPOTIFY', -1099], ['PUREGYM', -2499], ['STEAM GAMES', -1999], ['TFL TRAVEL', -820], ['COSTA COFFEE', -410]];
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let back = 5; back >= 0; back--) {
    const d0 = new Date(today.getFullYear(), today.getMonth() - back, 1), y = d0.getFullYear(), m = d0.getMonth() + 1;
    s.addTransaction({accountId: sant, date: iso(y, m, 1), amount: 245000, description: 'ACME LTD SALARY'});
    s.addTransaction({accountId: sant, date: iso(y, m, 2), amount: -80000, description: 'LANDLORD RENT'});
    s.addTransaction({accountId: sant, date: iso(y, m, 3), amount: -21000, description: 'LOAN PAYMENT'}); s.addTransaction({accountId: loan.id, date: iso(y, m, 3), amount: 21000, description: 'Payment'});
    s.addTransaction({accountId: sant, date: iso(y, m, 4), amount: -30000, description: 'To NatWest Savings'}); s.addTransaction({accountId: nws, date: iso(y, m, 4), amount: 30000, description: 'From Santander'});
    s.addTransaction({accountId: sant, date: iso(y, m, 5), amount: -5000, description: 'Monzo top up'}); s.addTransaction({accountId: mz, date: iso(y, m, 5), amount: 5000, description: 'Top up'});
    s.addTransaction({accountId: sant, date: iso(y, m, 6), amount: -6500, description: 'BRITISH GAS'});
    for (let i = 0; i < 28; i++) { const [n, a] = shops[Math.floor(rnd() * shops.length)]; s.addTransaction({accountId: i % 3 ? nw : mz, date: iso(y, m, 1 + Math.floor(rnd() * 27)), amount: Math.round(a * (.7 + rnd() * .6)), description: n}); }
    s.addTransaction({accountId: nw, date: iso(y, m, 10), amount: 12000, description: 'Freelance invoice'});
  }
  service.importCSV(s, acc('Trading 212').id, 'Action,Time,ISIN,Ticker,Name,No. of shares,Price / share,Currency (Price / share),Exchange rate,Result,Currency (Result),Total,Currency (Total),ID\nDeposit,2025-01-02 10:00:00,,,,,,,,,,2000.00,GBP,d1\nMarket buy,2025-01-03 10:00:00,IE00B3XXRP09,VUSA,Vanguard S&P 500,10,70.00,GBP,1,,,700.00,GBP,b1\nMarket buy,2025-02-03 10:00:00,US0378331005,AAPL,Apple,3,180.00,USD,1.25,,,432.00,GBP,b2\n', 'sample.csv');
  service.importCSV(s, acc('Crypto').id, 'Timestamp (UTC),Transaction Description,Currency,Amount,To Currency,To Amount,Native Currency,Native Amount,Native Amount (in USD),Transaction Kind\n2025-01-05 10:00:00,Buy BTC,GBP,-300,BTC,0.004,GBP,300,380,viban_purchase\n2025-02-06 10:00:00,Buy ETH,GBP,-150,ETH,0.06,GBP,150,190,viban_purchase\n', 'sample.csv');
  s.data.prices.VUSA = {gbp: 76.4, at: new Date().toISOString()}; s.data.prices.AAPL = {gbp: 150}; s.data.prices.BTC = {gbp: 82000}; s.data.prices.ETH = {gbp: 2400};
  s.data.budgets.push({id: 'b1', category: 'groceries', monthly: 30000}, {id: 'b2', category: 'takeaway', monthly: 5000}, {id: 'b3', category: 'subscriptions', monthly: 6000});
  s.data.goals.push({id: 'g1', name: 'Holiday', target: 200000, accountId: nws, deadline: iso(today.getFullYear() + 1, 6, 1)});
  s.setCurrentBalance(sant, 184200); s.setCurrentBalance(nw, 66000); s.setCurrentBalance(mz, 21000);
  s.save();
  return s;
}
module.exports = {build};
if (require.main === module) build(process.argv[2]);
