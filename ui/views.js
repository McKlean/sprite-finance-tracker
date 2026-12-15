// Read-only dashboards. Each view returns an HTML string from the global state S (defined in app.js).
const typeLabel = {current: 'Current account', credit: 'Credit card', savings: 'Savings', pot: 'Pot', loan: 'Loan', investment: 'Investments', crypto: 'Crypto', cash: 'Cash'};
const provLabel = {santander: 'Santander', natwest: 'NatWest', monzo: 'Monzo', trading212: 'Trading 212', cryptocom: 'Crypto.com', other: 'Other'};
const acctById = id => S.data.accounts.find(a => a.id === id);
const catById = id => S.data.categories.find(c => c.id === id);
const catName = id => catById(id)?.name || id || 'Uncategorised';
const catColor = id => catById(id)?.color || '#6b7280';
const fmtDate = iso => { if (!iso) return ''; const [y, m, d] = iso.split('-'); return `${d}/${m}/${y.slice(2)}`; };
const addDaysClient = (date, n) => new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const delta = (now, prev, goodWhenUp) => {
  if (!prev) return '<span class="muted">no previous data</span>';
  const d = now - prev, up = d > 0, good = goodWhenUp ? up : !up;
  return `<span class="${d === 0 ? 'muted' : good ? 'pos' : 'neg'}">${up ? '▲' : '▼'} ${gbp0(Math.abs(d))} vs last period</span>`;
};
const card = (title, body, extra = '') => `<section class="card">${title ? `<h2>${title}${extra ? `<span class="right">${extra}</span>` : ''}</h2>` : ''}${body}</section>`;
const empty = (t, s) => `<div class="empty"><b>${t}</b>${s || ''}</div>`;
const barColor = b => b.status === 'over' ? '#e34855' : b.status === 'fast' ? '#e8bd75' : '#2dd4bf';

function kpis(d) {
  const s = d.summary, p = d.previous, over = s.leftOver < 0;
  return `<div class="grid g5">
    <div class="card kpi"><div class="label">Money in</div><div class="value pos">${gbp(s.income)}</div><div class="delta">${delta(s.income, p.income, true)}</div></div>
    <div class="card kpi"><div class="label">Spent</div><div class="value">${gbp(s.spending)}</div><div class="delta">${delta(s.spending, p.spending, false)}</div></div>
    <div class="card kpi"><div class="label">Saved</div><div class="value" style="color:var(--teal)">${gbp(s.saved)}</div><div class="delta">${pct(s.savingsRate, 1)} of income</div></div>
    <div class="card kpi"><div class="label">Loan repayments</div><div class="value">${gbp(s.debt)}</div><div class="delta">${delta(s.debt, p.debt, false)}</div></div>
    <div class="card kpi hero"><div class="label">${over ? 'Overspent' : 'Left over'}</div><div class="value ${over ? 'neg' : 'pos'}">${gbp(s.leftOver)}</div><div class="delta">${s.complete ? 'final for this period' : s.remainingDays + ' days to go'}</div></div>
  </div>`;
}

function allocation(s) {
  if (!s.income && !s.spending) return card('Where your income went', empty('No activity in this period', 'Import a statement or add a transaction.'));
  const parts = [{label: 'Spent', value: s.spending, color: '#e34855'}, {label: 'Saved', value: s.saved, color: '#2dd4bf'}, {label: 'Loan', value: s.debt, color: '#fb7185'}, {label: 'Left over', value: Math.max(0, s.leftOver), color: '#74d9b1'}];
  return card('Where your income went', stack(parts) + `<p class="hint" style="margin:12px 0 0">Income ${gbp(s.income)} − spending ${gbp(s.spending)} − saved ${gbp(s.saved)} − loan ${gbp(s.debt)} = <b class="${s.leftOver < 0 ? 'neg' : 'pos'}">${gbp(s.leftOver)}</b>. Transfers between your own accounts are not counted as income or spending.</p>`);
}

function categoryCard(s) {
  const items = s.categories.map(c => ({label: catName(c.id), value: c.total, color: catColor(c.id)}));
  const top = items.slice(0, 8), rest = items.slice(8).reduce((t, i) => t + i.value, 0);
  const rows = rest ? [...top, {label: 'Other', value: rest, color: '#4b5563'}] : top;
  return card('Spending by category', `<div class="grid" style="grid-template-columns:200px 1fr;align-items:center">${donut(rows, {centre: gbp0(s.spending)})}<div>${hbars(rows.map(r => ({...r, extra: s.spending ? pct(r.value / s.spending) : ''})))}</div></div>`);
}

function historyCard(d) {
  const h = d.history, labels = h.map(x => monthLabel(x.period));
  return card('Last 12 months', bars(labels, [{name: 'Income', color: '#74d9b1', values: h.map(x => x.income)}, {name: 'Spending', color: '#e34855', values: h.map(x => x.spending)}, {name: 'Saved', color: '#2dd4bf', values: h.map(x => x.saved)}]));
}

function dailyCard(d) {
  const s = d.summary, ps = d.previous, out = [], prevOut = [];
  let acc = 0, accP = 0;
  for (let i = 0; i < s.days; i++) {
    const day = addDaysClient(s.from, i), pday = addDaysClient(ps.from, i);
    acc += s.daily[day] || 0; accP += ps.daily[pday] || 0;
    out.push(day <= d.today ? acc : null);
    prevOut.push(i < ps.days ? accP : null);
  }
  const labels = Array.from({length: s.days}, (_, i) => String(i + 1));
  return card('Cumulative spending', lines(labels, [{name: 'This period', color: '#e34855', values: out, area: true}, {name: 'Last period', color: '#85909d', values: prevOut, dash: true}], {dots: false}), s.complete ? '' : `projected ${gbp0(s.projectedSpending)}`);
}

function insightsCard(d) {
  return card('Insights', d.insights.length ? d.insights.map(i => `<div class="insight ${i.level}"><i></i><span>${esc(i.text)}</span></div>`).join('') : empty('Nothing to flag', 'Import some transactions to get insights.'));
}

function budgetsMini(d) {
  if (!d.budgets.length) return card('Budgets', empty('No budgets set', '<button data-act="go" data-view="budgets" class="small" style="margin-top:8px">Create budgets</button>'));
  return card('Budgets', d.budgets.slice(0, 7).map(b => `<div style="margin-bottom:11px"><div class="row" style="justify-content:space-between;margin-bottom:5px"><span>${esc(b.name)}</span><span class="muted num">${gbp0(b.spent)} / ${gbp0(b.limit)}</span></div><div class="progress"><i style="width:${Math.min(100, b.pct * 100)}%;background:${barColor(b)}"></i></div></div>`).join(''), '<button class="subtle small" data-act="go" data-view="budgets">All</button>');
}

function upcomingCard(d) {
  const horizon = addDaysClient(d.today, 30);
  const items = d.recurring.filter(r => r.active && r.next <= horizon).sort((a, b) => a.next.localeCompare(b.next)).slice(0, 8);
  const total = items.reduce((t, r) => t + r.average, 0);
  return card('Due in the next 30 days', items.length ? `<div class="list">${items.map(r => `<div class="item"><span class="grow">${esc(r.name)}</span><span class="muted">${fmtDate(r.next)}</span><span class="num" style="min-width:70px">${gbp(r.average)}</span></div>`).join('')}</div><p class="hint" style="margin-bottom:0">About ${gbp0(total)} of regular payments.</p>` : empty('No recurring payments detected yet', 'They appear after three similar payments.'));
}

function accountsMini(d) {
  const rows = S.data.accounts.filter(a => !a.archived && a.type !== 'pot').map(a => ({a, v: d.balances[a.id].total}));
  return card('Accounts', `<div class="list">${rows.map(({a, v}) => `<div class="item"><span class="dot" style="background:${a.color}"></span><span class="grow">${esc(a.name)}</span><span class="num ${v < 0 ? 'neg' : ''}">${gbp(v)}</span></div>`).join('')}</div><div class="row" style="justify-content:space-between;border-top:1px solid var(--line);margin-top:6px;padding-top:11px"><b>Net worth</b><b class="num">${gbp(d.netWorth.net)}</b></div>`);
}

function merchantsCard(s) {
  return card('Top merchants', s.merchants.length ? `<div class="list">${s.merchants.slice(0, 8).map(m => `<div class="item"><span class="dot" style="background:${catColor(m.category)}"></span><span class="grow">${esc(m.name)}</span><span class="muted">${m.count}×</span><span class="num" style="min-width:78px">${gbp(m.total)}</span></div>`).join('')}</div>` : empty('No spending yet'));
}

function largestCard(s) {
  return card('Biggest payments', s.largest.length ? `<div class="list">${s.largest.slice(0, 8).map(m => `<div class="item"><span class="muted">${fmtDate(m.date)}</span><span class="grow">${esc(m.name)}</span><span class="num" style="min-width:78px">${gbp(m.amount)}</span></div>`).join('')}</div>` : empty('No spending yet'));
}

function overview() {
  const d = S.dash, s = d.summary;
  if (!S.data.transactions.length && !S.data.trades.length) return welcome();
  return `<div class="grid">${kpis(d)}${allocation(s)}
  <div class="grid g21">${historyCard(d)}${insightsCard(d)}</div>
  <div class="grid g2">${categoryCard(s)}${dailyCard(d)}</div>
  <div class="grid g3">${budgetsMini(d)}${upcomingCard(d)}${accountsMini(d)}</div>
  <div class="grid g3">${merchantsCard(s)}${largestCard(s)}${card('Spending by weekday', heat(s.weekday))}</div>
  ${card('Net worth', lines(d.netWorthHistory.map(p => monthLabel(p.period)), [{name: 'Net worth', color: '#74d9b1', values: d.netWorthHistory.map(p => p.net), area: true}]))}
  </div>`;
}

function welcome() {
  return `<div class="welcome card"><h2>Welcome to Sprite Finance Tracker</h2>
  <p>Your accounts are already set up: Santander, NatWest ×2, Monzo, your loan, Trading 212 and Crypto.com. Everything is stored only on this PC.</p>
  <ol><li><b>Download statements</b> as CSV from each bank (Santander, NatWest and Monzo all offer this in online banking / the app).</li>
  <li>Open <b>Accounts</b> and press <b>Import CSV</b> on the matching account. Categories and transfers between your accounts are detected automatically.</li>
  <li>For Trading 212, use <b>History → Export</b>; for Crypto.com, <b>Transaction history → Export CSV</b>.</li>
  <li>Set your loan balance and payment on the <b>Loan</b> page, and budgets on <b>Budgets</b>.</li></ol>
  <div class="row"><button class="primary" data-act="go" data-view="accounts">Go to accounts</button><button data-act="import-any">Import a CSV now</button></div></div>`;
}

function accountsView() {
  const d = S.dash, s = d.summary, order = ['current', 'credit', 'savings', 'loan', 'investment', 'crypto', 'cash'];
  const cards = order.flatMap(t => S.data.accounts.filter(a => a.type === t && !a.archived)).map(a => {
    const bal = d.balances[a.id], per = s.byAccount[a.id] || {in: 0, out: 0, count: 0, transfersIn: 0, transfersOut: 0};
    const pots = S.data.accounts.filter(p => p.parentId === a.id && !p.archived);
    const potTotal = pots.reduce((t, p) => t + d.balances[p.id].total, 0);
    const portfolio = a.type === 'investment' || a.type === 'crypto';
    return `<div class="card acct" style="--c:${a.color}">
      <div class="row"><b>${esc(a.name)}</b><span class="pill">${esc(provLabel[a.provider] || a.provider)}</span><span class="pill">${typeLabel[a.type]}</span></div>
      <div class="bal ${bal.total < 0 ? 'neg' : ''}">${gbp(bal.total)}</div>
      ${a.type === 'credit' ? '<div class="meta"><span>' + (bal.total < 0 ? 'owed on card' : 'in credit') + '</span></div>' : ''}
      ${portfolio ? `<div class="meta"><span>Holdings ${gbp0(bal.invested)}</span>${a.type === 'investment' ? `<span>Cash ${gbp0(bal.cash)}</span>` : ''}</div>` : `<div class="meta"><span class="pos">In ${gbp(per.in)}</span><span class="neg">Out ${gbp(per.out)}</span><span>${per.count} txns</span></div>${per.transfersIn || per.transfersOut ? `<div class="meta"><span>Transfers in ${gbp(per.transfersIn || 0)}</span><span>out ${gbp(per.transfersOut || 0)}</span></div>` : ''}`}
      ${a.type === 'loan' && a.loan?.apr ? `<div class="meta"><span>${a.loan.apr}% APR</span><span>${gbp0(a.loan.monthlyPayment)}/month</span></div>` : ''}
      ${a.interestRate ? `<div class="meta"><span>${a.interestRate}% AER ≈ ${gbp(Math.round(Math.max(0, bal.total) * a.interestRate / 1200))}/month</span></div>` : ''}
      ${pots.length ? `<div class="pots"><div class="muted" style="font-size:10px;letter-spacing:1px">POTS · ${gbp(potTotal)}</div>${pots.map(p => `<div class="item"><span>${esc(p.name)}</span><span class="row"><b class="num">${gbp(d.balances[p.id].total)}</b><button class="subtle small" data-act="edit-account" data-id="${p.id}">Edit</button></span></div>`).join('')}</div>` : ''}
      <div class="row" style="flex-wrap:wrap"><button class="small primary" data-act="import" data-id="${a.id}">Import CSV</button><button class="small" data-act="set-balance" data-id="${a.id}">Set balance</button>${a.provider === 'monzo' && a.type === 'current' ? `<button class="small" data-act="add-pot" data-id="${a.id}">+ Pot</button>` : ''}<button class="small subtle" data-act="edit-account" data-id="${a.id}">Edit</button>${portfolio ? '' : `<button class="small subtle" data-act="view-account" data-id="${a.id}">Transactions →</button>`}</div>
    </div>`;
  }).join('');
  const flows = S.data.accounts.filter(a => !a.archived && ['current', 'credit', 'savings', 'cash'].includes(a.type));
  return `<div class="grid"><div class="toolbar"><button class="primary" data-act="add-account">+ Add account</button><button data-act="import-any">Import CSV…</button><span class="hint">Pots appear under their Monzo account. Importing the same file twice is safe: duplicates are skipped.</span></div>
  <div class="grid g3">${cards}</div>
  ${card('Money in vs out by account (this period)', bars(flows.map(a => a.name), [{name: 'In', color: '#74d9b1', values: flows.map(a => s.byAccount[a.id]?.in || 0)}, {name: 'Out', color: '#e34855', values: flows.map(a => s.byAccount[a.id]?.out || 0)}]))}</div>`;
}

function budgetsView() {
  const d = S.dash, rows = d.budgets;
  const totalLimit = rows.reduce((t, b) => t + b.limit, 0), totalSpent = rows.reduce((t, b) => t + b.spent, 0);
  const table = rows.length ? `<table><tr><th>Category</th><th class="num">Budget</th><th class="num">Spent</th><th class="num">Left</th><th style="width:28%">Progress</th><th class="num">Projected</th><th></th></tr>${rows.map(b => `<tr><td><span class="dot" style="background:${catColor(b.category)}"></span>${esc(b.name)}</td><td class="num">${gbp(b.limit)}</td><td class="num">${gbp(b.spent)}</td><td class="num ${b.remaining < 0 ? 'neg' : 'pos'}">${gbp(b.remaining)}</td><td><div class="progress"><i style="width:${Math.min(100, b.pct * 100)}%;background:${barColor(b)}"></i></div></td><td class="num ${b.projected > b.limit ? 'warn' : ''}">${gbp0(b.projected)}</td><td class="num"><button class="small subtle" data-act="edit-budget" data-id="${b.id}">Edit</button></td></tr>`).join('')}<tr><td><b>Total</b></td><td class="num"><b>${gbp(totalLimit)}</b></td><td class="num"><b>${gbp(totalSpent)}</b></td><td class="num"><b>${gbp(totalLimit - totalSpent)}</b></td><td></td><td></td><td></td></tr></table>` : empty('No budgets yet', 'Add one per category, or let the app suggest budgets from your last three months of spending.');
  const unbudgeted = d.summary.categories.filter(c => !S.data.budgets.some(b => b.category === c.id)).slice(0, 8);
  return `<div class="grid"><div class="toolbar"><button class="primary" data-act="add-budget">+ Add budget</button><button data-act="suggest-budgets">Suggest from last 3 months</button></div>${card('Budgets for ' + monthLabel(d.period, true), table)}
  ${unbudgeted.length ? card('Spending without a budget', hbars(unbudgeted.map(c => ({label: catName(c.id), value: c.total, color: catColor(c.id)})))) : ''}</div>`;
}

function savingsView() {
  const d = S.dash, h = d.history, s = d.summary;
  const accounts = S.data.accounts.filter(a => ['savings', 'pot'].includes(a.type) && !a.archived);
  const total = accounts.reduce((t, a) => t + d.balances[a.id].total, 0);
  const avg = h.slice(-6).reduce((t, x) => t + x.saved, 0) / Math.max(1, h.slice(-6).length);
  const interest = accounts.reduce((t, a) => t + Math.max(0, d.balances[a.id].total) * (a.interestRate || 0) / 1200, 0);
  const goals = d.goals.length ? d.goals.map(g => `<div style="margin-bottom:14px"><div class="row"><b>${esc(g.name)}</b><span class="muted">${g.deadline ? 'by ' + fmtDate(g.deadline) : ''}</span><span class="right num">${gbp0(g.current)} / ${gbp0(g.target)}</span><button class="small subtle" data-act="edit-goal" data-id="${g.id}">Edit</button></div><div class="progress" style="margin-top:6px"><i style="width:${g.pct * 100}%"></i></div><div class="hint" style="margin-top:5px">${pct(g.pct)} complete${g.perMonth ? ` · save ${gbp0(g.perMonth)}/month to hit the deadline` : ''}</div></div>`).join('') : empty('No savings goals', 'Set a target for a holiday, emergency fund, car…');
  const rate = lines(h.map(x => monthLabel(x.period)), [{name: 'Savings rate %', color: '#2dd4bf', values: h.map(x => x.income ? Math.round(x.saved / x.income * 100) * 100 : 0), area: true}], {format: v => Math.round(v / 100) + '%', tip: v => Math.round(v / 100) + '%'});
  return `<div class="grid"><div class="grid g4">
    <div class="card kpi"><div class="label">In savings & pots</div><div class="value" style="color:var(--teal)">${gbp(total)}</div></div>
    <div class="card kpi"><div class="label">Saved this period</div><div class="value">${gbp(s.saved)}</div><div class="delta">${pct(s.savingsRate, 1)} of income</div></div>
    <div class="card kpi"><div class="label">6‑month average</div><div class="value">${gbp0(avg)}</div><div class="delta">saved per month</div></div>
    <div class="card kpi"><div class="label">Interest (est.)</div><div class="value">${gbp0(interest)}</div><div class="delta">per month · set the rate on each account</div></div></div>
  <div class="grid g2">${card('Saved each month', bars(h.map(x => monthLabel(x.period)), [{name: 'Saved', color: '#2dd4bf', values: h.map(x => x.saved)}]))}
  ${card('Savings rate', rate)}</div>
  <div class="grid g2">${card('Savings accounts & pots', accounts.length ? `<div class="list">${accounts.map(a => `<div class="item"><span class="dot" style="background:${a.color}"></span><span class="grow">${esc(a.name)}</span><span class="pill">${typeLabel[a.type]}</span><b class="num">${gbp(d.balances[a.id].total)}</b></div>`).join('')}</div>` : empty('No savings accounts'))}
  ${card('Goals', goals, '<button class="small" data-act="add-goal">+ Goal</button>')}</div></div>`;
}

function amortise(owed, apr, payment, extra = 0) {
  const r = apr / 1200; let b = owed, n = 0, interest = 0;
  while (b > 0 && n < 1200) { const i = b * r; if (payment + extra <= i) return null; interest += i; b = b + i - (payment + extra); n++; }
  return {months: n, interest: Math.round(interest)};
}

function loanView() {
  const loans = S.dash.loans;
  if (!loans.length) return empty('No loan account', 'Add an account of type Loan on the Accounts page.');
  return `<div class="grid">${loans.map(l => {
    const sim = l.monthlyPayment && l.owed ? [5000, 10000, 20000].map(x => ({x, base: amortise(l.owed / 100, l.apr, l.monthlyPayment / 100), extra: amortise(l.owed / 100, l.apr, l.monthlyPayment / 100, x / 100)})) : [];
    const step = Math.max(1, Math.floor(l.schedule.length / 36));
    const sched = l.schedule.filter((_, i) => i % step === 0 || i === l.schedule.length - 1);
    return `<div class="grid g4">
      <div class="card kpi hero"><div class="label">${esc(l.name)} · still owed</div><div class="value neg">${gbp(l.owed)}</div><div class="delta">${pct(l.pctPaid, 1)} paid off</div></div>
      <div class="card kpi"><div class="label">Monthly payment</div><div class="value">${gbp(l.monthlyPayment)}</div><div class="delta">${l.apr}% APR · interest ≈ ${gbp0(l.interestPerMonth)}/month</div></div>
      <div class="card kpi"><div class="label">Debt-free</div><div class="value">${l.payoff ? monthLabel(l.payoff, true) : '—'}</div><div class="delta">${l.monthsLeft !== null ? l.monthsLeft + ' payments left' : l.warning || 'set payment details'}</div></div>
      <div class="card kpi"><div class="label">Interest still to pay</div><div class="value">${l.interestLeft !== null ? gbp0(l.interestLeft) : '—'}</div><div class="delta">paid back so far ${gbp0(l.paid)}</div></div></div>
    <div class="card"><div class="progress" style="height:10px"><i style="width:${l.pctPaid * 100}%;background:var(--green)"></i></div><div class="row" style="margin-top:12px"><button data-act="edit-account" data-id="${l.id}">Loan details</button><button data-act="set-balance" data-id="${l.id}">Set balance owed</button><button data-act="view-account" data-id="${l.id}">Payments →</button></div></div>
    <div class="grid g2">${l.schedule.length ? card('Projected balance', lines(sched.map(x => 'P' + x.n), [{name: 'Balance', color: '#fb7185', values: sched.map(x => x.balance), area: true}], {dots: false})) : card('Projected balance', empty('Add APR and monthly payment', 'Then you will see the payoff forecast.'))}
    ${card('What if you overpaid?', sim.length && sim[0].base ? `<table><tr><th>Extra / month</th><th class="num">Debt-free in</th><th class="num">Months saved</th><th class="num">Interest saved</th></tr>${sim.map(s => s.extra ? `<tr><td>+${gbp0(s.x)}</td><td class="num">${s.extra.months} months</td><td class="num pos">${s.base.months - s.extra.months}</td><td class="num pos">${gbp0((s.base.interest - s.extra.interest) * 100)}</td></tr>` : '').join('')}</table><p class="hint">Check your loan terms for early repayment charges before overpaying.</p>` : empty('Enter payment details first'))}</div>`;
  }).join('<div style="height:16px"></div>')}</div>`;
}

function portfolioView(type) {
  const accounts = S.data.accounts.filter(a => a.type === type), ids = new Set(accounts.map(a => a.id));
  const hs = S.dash.holdings.filter(h => ids.has(h.accountId));
  const value = hs.reduce((t, h) => t + h.value, 0), cost = hs.reduce((t, h) => t + h.cost, 0), realised = hs.reduce((t, h) => t + h.realised, 0);
  const divs = S.data.transactions.filter(t => ids.has(t.accountId) && t.category === 'interest').reduce((t, x) => t + x.amount, 0);
  const cash = accounts.reduce((t, a) => t + S.dash.balances[a.id].cash, 0);
  const isCrypto = type === 'crypto';
  const unpriced = hs.filter(h => !h.priced).length;
  const buttons = isCrypto ? `<button class="primary" data-act="sync-crypto">Refresh live prices</button>` : `<button class="primary" data-act="sync-t212">Sync from Trading 212</button>`;
  const rows = hs.length ? `<table><tr><th>Holding</th><th class="num">Quantity</th><th class="num">Avg cost</th><th class="num">Price</th><th class="num">Value</th><th class="num">Cost</th><th class="num">P/L</th><th class="num">P/L %</th><th class="num">Weight</th><th></th></tr>${hs.map(h => `<tr><td><b>${esc(h.symbol)}</b><div class="muted" style="font-size:11px">${esc(h.name !== h.symbol ? h.name : '')}</div></td><td class="num">${+h.quantity.toFixed(6)}</td><td class="num">${h.quantity ? gbp(Math.round(h.cost / h.quantity)) : '—'}</td><td class="num">${h.priced ? gbp(Math.round(h.price * 100)) : '<span class="warn">no price</span>'}</td><td class="num">${gbp(h.value)}</td><td class="num">${gbp(h.cost)}</td><td class="num ${h.pnl >= 0 ? 'pos' : 'neg'}">${gbp(h.pnl, {plus: true})}</td><td class="num ${h.pnl >= 0 ? 'pos' : 'neg'}">${h.cost ? (h.pnlPct >= 0 ? '+' : '') + h.pnlPct.toFixed(1) + '%' : '—'}</td><td class="num">${value ? pct(h.value / value, 1) : ''}</td><td><button class="small subtle" data-act="set-price" data-symbol="${esc(h.symbol)}">Price</button></td></tr>`).join('')}</table>` : empty('No holdings yet', isCrypto ? 'Import a Crypto.com transaction export, or add holdings by hand.' : 'Import a Trading 212 history export, or sync with your API key.');
  const tradeCount = S.data.trades.filter(t => ids.has(t.accountId)).length;
  return `<div class="grid"><div class="toolbar">${buttons}<button data-act="import-type" data-type="${type}">Import export CSV</button><button data-act="add-holding" data-type="${type}">+ Manual holding</button>${isCrypto ? '' : '<button data-act="t212-keys">API key…</button>'}<span class="hint">${tradeCount} trades imported${unpriced ? ` · <span class="warn">${unpriced} holdings have no live price</span>` : ''}</span></div>
  <div class="grid g5"><div class="card kpi hero"><div class="label">Portfolio value</div><div class="value">${gbp(value)}</div></div>
  <div class="card kpi"><div class="label">Total cost</div><div class="value">${gbp(cost)}</div></div>
  <div class="card kpi"><div class="label">Unrealised P/L</div><div class="value ${value - cost >= 0 ? 'pos' : 'neg'}">${gbp(value - cost, {plus: true})}</div><div class="delta">${cost ? ((value - cost) / cost * 100).toFixed(1) + '%' : ''}</div></div>
  <div class="card kpi"><div class="label">Realised P/L</div><div class="value ${realised >= 0 ? 'pos' : 'neg'}">${gbp(realised, {plus: true})}</div></div>
  <div class="card kpi"><div class="label">${isCrypto ? 'Cash' : 'Dividends & interest'}</div><div class="value">${gbp(isCrypto ? cash : divs)}</div>${isCrypto ? '' : `<div class="delta">cash ${gbp0(cash)}</div>`}</div></div>
  <div class="grid g12">${card('Allocation', donut(hs.slice(0, 10).map((h, i) => ({label: h.symbol, value: h.value, color: palette[i % palette.length]})), {centre: compact(value)}))}${card('Holdings', `<div class="scroll">${rows}</div>`)}</div></div>`;
}

function recurringView() {
  const r = S.dash.recurring, active = r.filter(x => x.active);
  const monthly = active.reduce((t, x) => t + x.monthly, 0);
  return `<div class="grid"><div class="grid g3"><div class="card kpi hero"><div class="label">Regular payments</div><div class="value">${gbp0(monthly)}<span class="muted" style="font-size:13px"> /month</span></div><div class="delta">${active.length} active · ${gbp0(monthly * 12)} a year</div></div></div>
  ${card('Detected recurring payments', r.length ? `<table><tr><th>Payment</th><th>Category</th><th>Frequency</th><th class="num">Typical</th><th class="num">Per month</th><th class="num">Per year</th><th>Last</th><th>Next due</th><th>Status</th></tr>${r.map(x => `<tr><td>${esc(x.name)}</td><td><span class="dot" style="background:${catColor(x.category)}"></span>${esc(catName(x.category))}</td><td>${x.frequency}</td><td class="num">${gbp(x.average)}</td><td class="num">${gbp(x.monthly)}</td><td class="num">${gbp0(x.annual)}</td><td>${fmtDate(x.last)}</td><td>${x.active ? fmtDate(x.next) : '—'}</td><td><span class="pill ${x.active ? 'good' : ''}">${x.active ? 'active' : 'stopped?'}</span></td></tr>`).join('')}</table>` : empty('Nothing detected yet', 'Needs at least three payments of a similar amount at regular intervals.'))}</div>`;
}

function reportsView() {
  const d = S.dash, h = d.history;
  const top = Object.entries(h.reduce((m, x) => { for (const [k, v] of Object.entries(x.byCategory)) m[k] = (m[k] || 0) + v; return m; }, {})).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k]) => k);
  const sum = key => h.reduce((t, x) => t + x[key], 0);
  const rows = h.slice().reverse();
  const nw = d.netWorthHistory;
  return `<div class="grid"><div class="toolbar"><button data-act="export-tx">Export transactions CSV</button><button data-act="print">Print report</button></div>
  <div class="grid g4"><div class="card kpi"><div class="label">12‑month income</div><div class="value pos">${gbp0(sum('income'))}</div></div><div class="card kpi"><div class="label">12‑month spending</div><div class="value">${gbp0(sum('spending'))}</div></div><div class="card kpi"><div class="label">12‑month saved</div><div class="value" style="color:var(--teal)">${gbp0(sum('saved'))}</div></div><div class="card kpi"><div class="label">Net worth</div><div class="value">${gbp0(d.netWorth.net)}</div><div class="delta">assets ${gbp0(d.netWorth.assets)} · debts ${gbp0(d.netWorth.liabilities)}</div></div></div>
  ${card('Month by month', `<table><tr><th>Period</th><th class="num">Income</th><th class="num">Spent</th><th class="num">Saved</th><th class="num">Loan</th><th class="num">Left over</th><th class="num">Savings rate</th><th class="num">Txns</th></tr>${rows.map(x => `<tr><td>${monthLabel(x.period, true)}</td><td class="num">${gbp(x.income)}</td><td class="num">${gbp(x.spending)}</td><td class="num">${gbp(x.saved)}</td><td class="num">${gbp(x.debt)}</td><td class="num ${x.leftOver < 0 ? 'neg' : 'pos'}">${gbp(x.leftOver)}</td><td class="num">${x.income ? pct(x.saved / x.income, 1) : '—'}</td><td class="num">${x.count}</td></tr>`).join('')}</table>`)}
  ${card('Category by month', `<div class="scroll"><table><tr><th>Category</th>${h.map(x => `<th class="num">${monthLabel(x.period)}</th>`).join('')}<th class="num">Total</th></tr>${top.map(c => `<tr><td><span class="dot" style="background:${catColor(c)}"></span>${esc(catName(c))}</td>${h.map(x => `<td class="num">${x.byCategory[c] ? gbp0(x.byCategory[c]) : '<span class="muted">·</span>'}</td>`).join('')}<td class="num"><b>${gbp0(h.reduce((t, x) => t + (x.byCategory[c] || 0), 0))}</b></td></tr>`).join('')}</table></div>`)}
  ${card('Net worth over time', lines(nw.map(p => monthLabel(p.period)), [{name: 'Assets', color: '#74d9b1', values: nw.map(p => p.assets)}, {name: 'Debts', color: '#e34855', values: nw.map(p => p.liabilities)}, {name: 'Net worth', color: '#7cc4f5', values: nw.map(p => p.net), area: true}]))}</div>`;
}
