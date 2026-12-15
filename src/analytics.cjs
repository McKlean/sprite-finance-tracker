// Pure functions over the data object. Money is integer pence; periods are YYYY-MM strings.
const defaults = require('./defaults.cjs');

const SAVINGS_TYPES = new Set(['savings', 'pot', 'investment', 'crypto']);
const SPENDABLE = new Set(['current', 'credit', 'cash']);
const catMap = data => new Map(data.categories.map(c => [c.id, c]));
const acctMap = data => new Map(data.accounts.map(a => [a.id, a]));

// ---------- dates
const pad = n => String(n).padStart(2, '0');
const ym = (y, m) => `${y}-${pad(m)}`;
function addMonths(period, n) { const [y, m] = period.split('-').map(Number); const t = y * 12 + (m - 1) + n; return ym(Math.floor(t / 12), (t % 12) + 1); }
function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
// Period `P` with start day D runs D of P .. (D-1) of next month (D=1 => calendar month).
function periodRange(period, startDay = 1) {
  const [y, m] = period.split('-').map(Number);
  const d = Math.min(Math.max(startDay, 1), 28);
  const from = `${period}-${pad(d)}`;
  if (d === 1) return {from, to: `${period}-${pad(daysInMonth(y, m))}`};
  const next = addMonths(period, 1);
  return {from, to: `${next}-${pad(d - 1)}`};
}
function periodOf(date, startDay = 1) {
  const [y, m, d] = date.split('-').map(Number);
  return d >= Math.min(Math.max(startDay, 1), 28) || startDay === 1 ? ym(y, m) : addMonths(ym(y, m), -1);
}
const todayISO = () => { const n = new Date(); return `${n.getFullYear()}-${pad(n.getMonth() + 1)}-${pad(n.getDate())}`; };
function dayDiff(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000); }
function addDays(date, n) { const t = new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000); return t.toISOString().slice(0, 10); }

// ---------- categorisation
function compile(rule) {
  try { return new RegExp(rule.pattern, 'i'); } catch { return new RegExp(String(rule.pattern).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); }
}
// Built-in keywords must start at a word boundary so "tfl" does not match "netflix" or "rent" match "current".
const builtin = defaults.rules.map(r => ({category: r.category, re: new RegExp('(?<![a-z0-9])(?:' + r.pattern + ')', 'i')}));
function categorise(data, tx) {
  const text = `${tx.merchant} ${tx.description}`.toLowerCase();
  for (const rule of data.rules) if (rule.pattern && compile(rule).test(text)) return rule.category;
  for (const rule of builtin) if (rule.re.test(text)) return rule.category;
  return tx.amount > 0 ? 'other-income' : 'uncategorised';
}
// Fills categories for transactions that haven't been set by hand.
function applyCategories(data, {all = false} = {}) {
  let changed = 0;
  for (const tx of data.transactions) {
    if (tx.manualCategory) continue;
    if (!all && tx.category && tx.category !== 'uncategorised' && tx.category !== 'other-income') continue;
    if (tx.kind === 'transfer' && tx.category) continue;
    const next = categorise(data, tx);
    if (next !== tx.category) { tx.category = next; changed++; }
  }
  return changed;
}

// ---------- transfers
// Pairs an outflow on one account with an equal inflow on another within `window` days.
function detectTransfers(data, window = 4) {
  const accounts = acctMap(data);
  const free = data.transactions.filter(t => !t.transferId && accounts.has(t.accountId));
  const outs = free.filter(t => t.amount < 0).sort((a, b) => a.date.localeCompare(b.date));
  const ins = free.filter(t => t.amount > 0);
  const used = new Set();
  let paired = 0;
  for (const out of outs) {
    let best = null, bestGap = Infinity;
    for (const inn of ins) {
      if (used.has(inn.id) || inn.accountId === out.accountId || inn.amount !== -out.amount) continue;
      const gap = Math.abs(dayDiff(out.date, inn.date));
      if (gap <= window && gap < bestGap) { best = inn; bestGap = gap; }
    }
    if (best) {
      used.add(best.id);
      const id = 'trf_' + out.id.slice(-8) + best.id.slice(-4);
      for (const t of [out, best]) { t.transferId = id; t.kind = 'transfer'; if (!t.manualCategory) t.category = 'transfer'; }
      paired++;
    }
  }
  return paired;
}
function unlinkTransfer(data, transferId) {
  for (const t of data.transactions) if (t.transferId === transferId) { t.transferId = ''; t.kind = t.amount >= 0 ? 'income' : 'expense'; t.manualCategory = false; t.category = ''; }
}

// ---------- investments
function holdingsFromTrades(data) {
  const book = new Map();
  const trades = [...data.trades].sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
  for (const t of trades) {
    const key = t.accountId + '|' + t.symbol;
    const h = book.get(key) || {accountId: t.accountId, symbol: t.symbol, name: t.name || t.symbol, isin: t.isin || '', quantity: 0, cost: 0, realised: 0, source: 'trades'};
    if (t.name) h.name = t.name;
    if (t.side === 'sell') {
      const avg = h.quantity > 0 ? h.cost / h.quantity : 0;
      const qty = Math.min(t.quantity, h.quantity);
      h.realised += t.value - avg * qty;
      h.cost -= avg * qty; h.quantity -= qty;
    } else { h.quantity += t.quantity; h.cost += t.side === 'reward' ? 0 : t.value; }
    if (h.quantity < 1e-10) { h.quantity = 0; h.cost = 0; }
    book.set(key, h);
  }
  return [...book.values()];
}
function holdings(data) {
  const derived = holdingsFromTrades(data);
  const known = new Set(derived.map(h => h.accountId + '|' + h.symbol));
  const manual = data.holdings.filter(h => !known.has(h.accountId + '|' + h.symbol)).map(h => ({...h, cost: h.cost || 0, realised: 0}));
  return [...derived, ...manual].filter(h => h.quantity > 0).map(h => {
    const p = data.prices[h.symbol];
    const price = p?.gbp;
    const value = Number.isFinite(price) ? Math.round(price * h.quantity * 100) : (h.valueOverride ?? h.cost);
    return {...h, price: Number.isFinite(price) ? price : null, priceAt: p?.at || '', value: Math.round(value), cost: Math.round(h.cost), pnl: Math.round(value - h.cost), pnlPct: h.cost > 0 ? (value - h.cost) / h.cost * 100 : 0, realised: Math.round(h.realised || 0), priced: Number.isFinite(price)};
  }).sort((a, b) => b.value - a.value);
}

// ---------- balances
function balances(data, asOf = '9999-12-31') {
  const out = new Map(data.accounts.map(a => [a.id, a.openingBalance]));
  for (const t of data.transactions) if (t.date <= asOf && out.has(t.accountId)) out.set(t.accountId, out.get(t.accountId) + t.amount);
  // Investment/crypto accounts: cash from deposits less trade settlements, plus market value of what's held.
  const acctTypes = acctMap(data);
  for (const t of data.trades) {
    const a = acctTypes.get(t.accountId);
    if (!a || t.date > asOf) continue;
    if (a.type === 'investment') out.set(a.id, out.get(a.id) + (t.side === 'sell' ? t.value : t.side === 'buy' ? -t.value : 0));
  }
  const held = new Map();
  const asOfData = asOf === '9999-12-31' ? data : {...data, trades: data.trades.filter(t => t.date <= asOf)};
  for (const h of holdings(asOfData)) held.set(h.accountId, (held.get(h.accountId) || 0) + h.value);
  const result = {};
  for (const a of data.accounts) {
    const cash = out.get(a.id);
    const invested = held.get(a.id) || 0;
    result[a.id] = {cash, invested, total: a.type === 'crypto' ? invested + cash : cash + invested};
  }
  return result;
}
function netWorth(data, asOf) {
  const bal = balances(data, asOf);
  let assets = 0, liabilities = 0;
  const byType = {};
  for (const a of data.accounts) {
    if (a.archived || !a.includeInNetWorth) continue;
    const v = bal[a.id].total;
    byType[a.type] = (byType[a.type] || 0) + v;
    if (v >= 0) assets += v; else liabilities += -v;
  }
  return {assets, liabilities, net: assets - liabilities, byType};
}
function netWorthHistory(data, months = 12, startDay = 1) {
  const now = periodOf(todayISO(), startDay), points = [];
  for (let i = months - 1; i >= 0; i--) {
    const p = addMonths(now, -i);
    const end = i === 0 ? todayISO() : periodRange(p, startDay).to;
    const w = netWorth(data, end);
    points.push({period: p, date: end, ...w});
  }
  return points;
}

// ---------- period summary
function classify(data, tx, ctx) {
  const account = ctx.accounts.get(tx.accountId);
  const cat = ctx.cats.get(tx.category) || ctx.cats.get('uncategorised');
  if (!account) return {bucket: 'ignore'};
  if (tx.kind === 'transfer' || cat?.kind === 'transfer') {
    const counterpart = tx.transferId ? ctx.byTransfer.get(tx.transferId)?.find(t => t.id !== tx.id) : null;
    const other = counterpart ? ctx.accounts.get(counterpart.accountId) : null;
    if (SAVINGS_TYPES.has(account.type)) {
      // Money moving in/out of a savings-type account from another tracked account.
      if (other && SAVINGS_TYPES.has(other.type)) return {bucket: 'internal'};
      return {bucket: 'saved', value: tx.amount};
    }
    if (other?.type === 'loan' && tx.amount < 0) return {bucket: 'debt', value: -tx.amount};
    if (account.type === 'loan') return {bucket: 'internal'};
    if (!other && cat?.id === 'savings' && tx.amount < 0) return {bucket: 'saved', value: -tx.amount};
    return {bucket: 'internal'};
  }
  if (account.type === 'loan') return {bucket: 'internal'};
  if (cat?.kind === 'income') return tx.amount > 0 ? {bucket: 'income', value: tx.amount} : {bucket: 'expense', value: -tx.amount, cat: cat.id};
  if (cat?.kind === 'saving') {
    if (SAVINGS_TYPES.has(account.type)) return {bucket: 'internal'};
    return {bucket: 'saved', value: -tx.amount};
  }
  // Expense category: negative = spending, positive = refund reducing spending.
  return {bucket: 'expense', value: -tx.amount, cat: cat?.id || 'uncategorised'};
}
function makeCtx(data) {
  const byTransfer = new Map();
  for (const t of data.transactions) if (t.transferId) { const l = byTransfer.get(t.transferId) || []; l.push(t); byTransfer.set(t.transferId, l); }
  return {accounts: acctMap(data), cats: catMap(data), byTransfer};
}

function summarise(data, from, to, ctx = makeCtx(data)) {
  const s = {from, to, income: 0, spending: 0, saved: 0, debt: 0, count: 0, byCategory: {}, byAccount: {}, byMerchant: {}, daily: {}, incomeBy: {}, largest: [], weekday: Array(7).fill(0)};
  const txs = data.transactions.filter(t => t.date >= from && t.date <= to);
  for (const t of txs) {
    s.count++;
    const acc = s.byAccount[t.accountId] || (s.byAccount[t.accountId] = {in: 0, out: 0, transfersIn: 0, transfersOut: 0, count: 0});
    acc.count++;
    const c = classify(data, t, ctx);
    if (c.bucket === 'income') { s.income += c.value; s.incomeBy[t.category] = (s.incomeBy[t.category] || 0) + c.value; acc.in += t.amount; }
    else if (c.bucket === 'expense') {
      s.spending += c.value; s.byCategory[c.cat] = (s.byCategory[c.cat] || 0) + c.value;
      s.daily[t.date] = (s.daily[t.date] || 0) + c.value;
      if (t.amount < 0) { acc.out += -t.amount; const m = (t.merchant || t.description || 'Unknown').toLowerCase().replace(/\s+/g, ' ').slice(0, 40); const mm = s.byMerchant[m] || (s.byMerchant[m] = {name: t.merchant || t.description || 'Unknown', total: 0, count: 0, category: c.cat}); mm.total += -t.amount; mm.count++; }
      else acc.in += t.amount;
      if (t.amount < 0) s.largest.push({id: t.id, date: t.date, name: t.merchant || t.description, amount: -t.amount, category: c.cat});
      if (t.amount < 0) s.weekday[new Date(t.date + 'T00:00:00Z').getUTCDay()] += -t.amount;
    }
    else if (c.bucket === 'saved') { s.saved += c.value; if (t.amount > 0) acc.transfersIn += t.amount; else acc.transfersOut += -t.amount; }
    else if (c.bucket === 'debt') { s.debt += c.value; acc.transfersOut += c.value; }
    else if (c.bucket === 'internal') { if (t.amount > 0) acc.transfersIn += t.amount; else acc.transfersOut += -t.amount; }
  }
  s.largest.sort((a, b) => b.amount - a.amount); s.largest = s.largest.slice(0, 10);
  s.net = s.income - s.spending;                         // income less everyday spending
  s.leftOver = s.income - s.spending - s.saved - s.debt; // what is left after saving and loan repayments
  s.savingsRate = s.income > 0 ? s.saved / s.income : 0;
  s.categories = Object.entries(s.byCategory).map(([id, total]) => ({id, total})).sort((a, b) => b.total - a.total);
  s.merchants = Object.values(s.byMerchant).sort((a, b) => b.total - a.total).slice(0, 15);
  return s;
}

function periodSummary(data, period, startDay = data.settings.monthStartDay) {
  const {from, to} = periodRange(period, startDay);
  const s = summarise(data, from, to);
  const today = todayISO();
  const total = dayDiff(from, to) + 1;
  const elapsed = today < from ? 0 : today > to ? total : dayDiff(from, today) + 1;
  s.period = period; s.days = total; s.elapsed = elapsed; s.remainingDays = Math.max(0, total - elapsed);
  s.avgDaily = elapsed ? s.spending / elapsed : 0;
  s.projectedSpending = elapsed && elapsed < total ? Math.round(s.avgDaily * total) : s.spending;
  s.complete = today > to;
  return s;
}

function history(data, months = 12, startDay = data.settings.monthStartDay) {
  const now = periodOf(todayISO(), startDay), ctx = makeCtx(data), out = [];
  for (let i = months - 1; i >= 0; i--) {
    const p = addMonths(now, -i), {from, to} = periodRange(p, startDay);
    const s = summarise(data, from, to, ctx);
    out.push({period: p, income: s.income, spending: s.spending, saved: s.saved, debt: s.debt, net: s.net, leftOver: s.leftOver, count: s.count, byCategory: s.byCategory});
  }
  return out;
}

// ---------- budgets
function budgetStatus(data, period, startDay = data.settings.monthStartDay) {
  const s = periodSummary(data, period, startDay);
  const cats = catMap(data);
  return data.budgets.map(b => {
    const spent = s.byCategory[b.category] || 0;
    const limit = b.monthly;
    const expectedByNow = s.days ? limit * (s.elapsed / s.days) : 0;
    return {id: b.id, category: b.category, name: cats.get(b.category)?.name || b.category, limit, spent, remaining: limit - spent, pct: limit ? spent / limit : 0,
      pace: expectedByNow ? spent / expectedByNow : 0, status: spent > limit ? 'over' : spent > expectedByNow * 1.15 && !s.complete ? 'fast' : 'ok',
      projected: s.elapsed && s.elapsed < s.days ? Math.round(spent / s.elapsed * s.days) : spent};
  }).sort((a, b) => b.pct - a.pct);
}

// ---------- recurring payments
const norm = s => String(s || '').toLowerCase().replace(/[0-9]+/g, '').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 28);
function detectRecurring(data) {
  const groups = new Map();
  for (const t of data.transactions) {
    if (t.amount >= 0 || t.kind === 'transfer') continue;
    const key = norm(t.merchant || t.description);
    if (!key) continue;
    (groups.get(key) || groups.set(key, []).get(key)).push(t);
  }
  const found = [];
  for (const [key, list] of groups) {
    if (list.length < 3) continue;
    list.sort((a, b) => a.date.localeCompare(b.date));
    const gaps = list.slice(1).map((t, i) => dayDiff(list[i].date, t.date)).filter(g => g > 0);
    if (gaps.length < 2) continue;
    const med = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)];
    const freq = [[7, 'weekly', 2], [14, 'fortnightly', 3], [30.4, 'monthly', 5], [91, 'quarterly', 8], [365, 'yearly', 15]].find(([d, , tol]) => Math.abs(med - d) <= tol);
    if (!freq) continue;
    const amounts = list.map(t => -t.amount), avg = amounts.reduce((a, b) => a + b, 0) / amounts.length;
    const steady = amounts.filter(a => Math.abs(a - avg) / avg < 0.2).length / amounts.length >= 0.7;
    if (!steady) continue;
    const last = list[list.length - 1];
    const perYear = {weekly: 52, fortnightly: 26, monthly: 12, quarterly: 4, yearly: 1}[freq[1]];
    let next = addDays(last.date, Math.round(freq[0]));
    const today = todayISO();
    let guard = 0; while (next < today && guard++ < 400) next = addDays(next, Math.round(freq[0]));
    const recent = dayDiff(last.date, today) <= freq[0] * 2.2;
    found.push({key, name: last.merchant || last.description, amount: Math.round(last.amount * -1), average: Math.round(avg), frequency: freq[1], count: list.length, last: last.date, next, active: recent, annual: Math.round(avg * perYear), monthly: Math.round(avg * perYear / 12), category: last.category, accountId: last.accountId});
  }
  return found.sort((a, b) => b.annual - a.annual);
}

// ---------- loans
function loanReport(data) {
  const bal = balances(data), out = [];
  const ctx = makeCtx(data);
  for (const a of data.accounts.filter(x => x.type === 'loan' && !x.archived)) {
    const owed = Math.max(0, -bal[a.id].total);
    const L = a.loan || {};
    const r = (L.apr || 0) / 100 / 12;
    const P = L.monthlyPayment || 0;
    let months = null, interestLeft = null, payoff = null;
    if (owed > 0 && P > 0) {
      if (r === 0) months = Math.ceil(owed / P);
      else if (P > owed * r) months = Math.ceil(-Math.log(1 - r * owed / P) / Math.log(1 + r));
      if (months !== null) {
        interestLeft = Math.max(0, Math.round(months * P - owed));
        const [y, m] = todayISO().split('-').map(Number);
        payoff = addMonths(ym(y, m), months);
      }
    }
    const paid = data.transactions.filter(t => t.accountId === a.id && t.amount > 0).reduce((s, t) => s + t.amount, 0);
    const principal = L.principal || owed + paid;
    // Amortisation schedule (next 60 payments max) for charts
    const schedule = [];
    if (months !== null) { let b = owed; for (let i = 1; i <= Math.min(months, 600); i++) { const interest = Math.round(b * r); const principalPart = Math.min(b, P - interest); b = Math.max(0, b - principalPart); schedule.push({n: i, interest, principal: principalPart, balance: b}); if (b === 0) break; } }
    out.push({id: a.id, name: a.name, owed, principal, paid, pctPaid: principal ? Math.min(1, Math.max(0, 1 - owed / principal)) : 0, apr: L.apr || 0, monthlyPayment: P, monthsLeft: months, interestLeft, payoff, schedule,
      interestPerMonth: Math.round(owed * r), warning: owed > 0 && P > 0 && months === null ? 'Monthly payment does not cover the interest.' : ''});
  }
  return out;
}

// ---------- goals
function goalStatus(data) {
  const bal = balances(data);
  return data.goals.map(g => {
    const current = g.accountId && bal[g.accountId] ? bal[g.accountId].total : (g.saved || 0);
    const remaining = Math.max(0, g.target - current);
    const monthsLeft = g.deadline ? Math.max(0, dayDiff(todayISO(), g.deadline) / 30.4) : null;
    return {...g, current, remaining, pct: g.target ? Math.min(1, current / g.target) : 0, perMonth: monthsLeft ? Math.ceil(remaining / Math.max(monthsLeft, 1)) : null};
  });
}

// ---------- insights (plain-English observations)
function insights(data, period) {
  const startDay = data.settings.monthStartDay;
  const now = periodSummary(data, period, startDay);
  const prev = periodSummary(data, addMonths(period, -1), startDay);
  const cats = catMap(data), tips = [];
  const name = id => cats.get(id)?.name || id;
  const fmt = p => '£' + (p / 100).toLocaleString('en-GB', {minimumFractionDigits: 2, maximumFractionDigits: 2});
  if (now.income > 0 && now.leftOver < 0) tips.push({level: 'bad', text: `You are ${fmt(-now.leftOver)} over your income this period after saving and loan payments.`});
  else if (now.income > 0) tips.push({level: 'good', text: `${fmt(now.leftOver)} left over after spending and saving (${Math.round(now.savingsRate * 100)}% of income saved).`});
  if (!now.complete && now.elapsed > 3) tips.push({level: now.projectedSpending > now.income && now.income ? 'warn' : 'info', text: `At the current pace you will spend about ${fmt(now.projectedSpending)} this period (${fmt(Math.round(now.avgDaily))}/day).`});
  const moves = Object.keys({...now.byCategory, ...prev.byCategory}).map(id => ({id, diff: (now.byCategory[id] || 0) - (prev.byCategory[id] || 0), now: now.byCategory[id] || 0})).filter(m => prev.byCategory[m.id] > 2000 && now.complete !== false).sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
  if (moves[0] && Math.abs(moves[0].diff) > 2000) tips.push({level: moves[0].diff > 0 ? 'warn' : 'good', text: `${name(moves[0].id)} is ${moves[0].diff > 0 ? 'up' : 'down'} ${fmt(Math.abs(moves[0].diff))} on last period.`});
  const rec = detectRecurring(data).filter(r => r.active);
  if (rec.length) tips.push({level: 'info', text: `${rec.length} recurring payments cost about ${fmt(rec.reduce((s, r) => s + r.monthly, 0))} a month.`});
  const bs = budgetStatus(data, period, startDay).filter(b => b.status === 'over');
  if (bs.length) tips.push({level: 'bad', text: `Over budget: ${bs.map(b => b.name).join(', ')}.`});
  const unc = data.transactions.filter(t => t.category === 'uncategorised').length;
  if (unc) tips.push({level: 'info', text: `${unc} transaction${unc === 1 ? '' : 's'} still uncategorised. Categorising them improves every chart.`});
  for (const l of loanReport(data)) if (l.warning) tips.push({level: 'bad', text: `${l.name}: ${l.warning}`});
  return tips;
}

function dashboard(data, period) {
  const startDay = data.settings.monthStartDay;
  const hist = history(data, 12, startDay);
  const s = periodSummary(data, period, startDay);
  return {
    period, startDay, summary: s, previous: periodSummary(data, addMonths(period, -1), startDay), history: hist,
    balances: balances(data), netWorth: netWorth(data), netWorthHistory: netWorthHistory(data, 12, startDay),
    budgets: budgetStatus(data, period, startDay), recurring: detectRecurring(data), loans: loanReport(data), goals: goalStatus(data),
    holdings: holdings(data), insights: insights(data, period), today: todayISO()
  };
}

module.exports = {categorise, applyCategories, detectTransfers, unlinkTransfer, holdings, holdingsFromTrades, balances, netWorth, netWorthHistory, summarise, periodSummary, periodRange, periodOf, addMonths, history, budgetStatus, detectRecurring, loanReport, goalStatus, insights, dashboard, todayISO, dayDiff, addDays, SAVINGS_TYPES, SPENDABLE};
