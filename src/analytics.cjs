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
  // The cleaned merchant is the best evidence; the raw bank description (which may mention fees or references) is the fallback.
  for (const text of [`${tx.merchant}`.toLowerCase(), `${tx.merchant} ${tx.description}`.toLowerCase()]) {
    if (!text.trim()) continue;
    for (const rule of data.rules) if (rule.pattern && compile(rule).test(text)) return rule.category;
    for (const rule of builtin) if (rule.re.test(text)) return rule.category;
  }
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
  // Holdings typed in or read from a screenshot can override trade history, which may be incomplete (exports often cover one year).
  const overridden = new Set(data.holdings.filter(h => h.override).map(h => h.accountId + '|' + h.symbol));
  const realised = new Map(derived.map(h => [h.accountId + '|' + h.symbol, h.realised]));
  const manual = data.holdings.filter(h => h.override || h.source === 'api' || h.source === 'screenshot' || !known.has(h.accountId + '|' + h.symbol)).map(h => ({...h, cost: h.cost || 0, realised: realised.get(h.accountId + '|' + h.symbol) || 0}));
  // An account with a complete snapshot (broker API or screenshot) is described by that snapshot alone.
  const complete = new Set(data.holdings.filter(h => h.source === 'api' || h.source === 'screenshot').map(h => h.accountId));
  return [...derived.filter(h => !overridden.has(h.accountId + '|' + h.symbol) && !complete.has(h.accountId)), ...manual].filter(h => h.quantity > 0).map(h => {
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

// The transactions that make up one category's spending in a period (what the budget "Spent" figure adds up).
function categoryTransactions(data, period, category, startDay = data.settings.monthStartDay) {
  const {from, to} = periodRange(period, startDay), ctx = makeCtx(data);
  return data.transactions.filter(t => t.date >= from && t.date <= to).map(t => ({t, c: classify(data, t, ctx)}))
    .filter(x => x.c.bucket === 'expense' && x.c.cat === category)
    .sort((a, b) => b.t.date.localeCompare(a.t.date))
    .map(({t, c}) => ({id: t.id, date: t.date, accountId: t.accountId, merchant: t.merchant || '', description: t.description, amount: t.amount, value: c.value, category: t.category, manual: !!t.manualCategory}));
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
  const pad = n => String(n).padStart(2, '0');
  return data.budgets.map(b => {
    const name = cats.get(b.category)?.name || b.category;
    if (b.period === 'yearly' && b.annual > 0) {
      // A yearly bill is set aside monthly but only paid once: measure it across its own 12-month budget year.
      const due = b.dueMonth >= 1 && b.dueMonth <= 12 ? b.dueMonth : 1, [py, pm] = period.split('-').map(Number);
      const ys = pm >= due ? py : py - 1, startP = `${ys}-${pad(due)}`, endP = addMonths(startP, 11);
      const yFrom = periodRange(startP, startDay).from, yTo = periodRange(endP, startDay).to;
      const spent = summarise(data, yFrom, s.to < yTo ? s.to : yTo).byCategory[b.category] || 0;
      const elapsedMonths = Math.min(12, Math.max(1, (py * 12 + pm) - (ys * 12 + due) + 1));
      const monthly = Math.round(b.annual / 12), setAside = Math.min(b.annual, monthly * elapsedMonths);
      return {id: b.id, category: b.category, name, yearly: true, annual: b.annual, dueMonth: due, dueSet: !!b.dueMonth, yearFrom: yFrom, yearTo: yTo, limit: b.annual, monthlyEquiv: monthly, spent, spentMonth: s.byCategory[b.category] || 0,
        remaining: b.annual - spent, pct: b.annual ? spent / b.annual : 0, pace: 0, status: spent > b.annual ? 'over' : 'ok', projected: spent, setAside, savedUp: setAside - spent, monthsIn: elapsedMonths};
    }
    const spent = s.byCategory[b.category] || 0;
    const limit = b.monthly;
    const expectedByNow = s.days ? limit * (s.elapsed / s.days) : 0;
    return {id: b.id, category: b.category, name, limit, monthlyEquiv: limit, spentMonth: spent, spent, remaining: limit - spent, pct: limit ? spent / limit : 0,
      pace: expectedByNow ? spent / expectedByNow : 0, status: spent > limit ? 'over' : spent > expectedByNow * 1.15 && !s.complete ? 'fast' : 'ok',
      projected: s.elapsed && s.elapsed < s.days ? Math.round(spent / s.elapsed * s.days) : spent};
  }).sort((a, b) => b.pct - a.pct);
}

// ---------- recurring payments
const STOP = new Set(['ltd', 'limited', 'london', 'dublin', 'luton', 'uk', 'gb', 'gbr', 'com', 'www', 'the', 'payment', 'payments', 'card', 'direct', 'debit', 'dd', 'pymts', 'subscr', 'sub', 'subscription', 'services', 'service', 'paypal', 'online', 'transaction', 'google', 'apple', 'bill', 'pmt', 'ref', 'inc', 'plc', 'co']);
// "Spotify P450E6717E London" and "Spotify Limited London" must land in the same group: key on the first real word.
function recKey(t, n = 1) {
  const words = String(t.merchant || t.description || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
  return words.filter(w => /^[a-z]{2,}$/.test(w) && !STOP.has(w) && (w.length >= 3 || n > 1)).slice(0, n).join(' ');
}
const KNOWN_SUBS = /netflix|spotify|disney|prime video|amazon prime|youtube|apple\.com\/bill|icloud|google one|openai|chatgpt|anthropic|claude|github|adobe|microsoft|notion|discord|patreon|dropbox|nord|playstation|xbox|nintendo|audible|crunchyroll|ovh|canva|dazn|now tv|paramount|duolingo|gym/i;
const FREQS = [[7, 'weekly', 2, 52], [14, 'fortnightly', 3, 26], [28, '4-weekly', 1.5, 13], [30.4, 'monthly', 5, 12], [91, 'quarterly', 8, 4], [365, 'yearly', 15, 1]];
function detectRecurring(data) {
  const groups = new Map(), today = todayISO();
  const accounts = acctMap(data);
  for (const t of data.transactions) {
    if (t.amount >= 0 || t.kind === 'transfer' || accounts.get(t.accountId)?.type === 'loan') continue;
    const key = recKey(t);
    if (!key) continue;
    (groups.get(key) || groups.set(key, []).get(key)).push(t);
  }
  const overrides = new Map(data.recurring.filter(r => r.kind === 'override').map(r => [r.key, r]));
  const found = [];
  for (const [key, list] of groups) {
    list.sort((a, b) => a.date.localeCompare(b.date));
    const last = list[list.length - 1], sample = list.map(t => t.merchant || t.description).join(' ');
    const known = KNOWN_SUBS.test(sample);
    if (list.length < 3 && !known) continue;
    const gaps = list.slice(1).map((t, i) => dayDiff(list[i].date, t.date)).filter(g => g > 0);
    let freq = null;
    if (gaps.length >= 2) {
      const med = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)];
      freq = FREQS.find(([d, , tol]) => Math.abs(med - d) <= tol);
    } else if (gaps.length === 1) freq = FREQS.find(([d, , tol]) => Math.abs(gaps[0] - d) <= tol);
    const estimated = list.length < 3;
    if (!freq && estimated && known) freq = FREQS.find(f => f[1] === 'monthly');
    if (!freq) continue;
    const amounts = list.map(t => -t.amount), avg = amounts.reduce((a, b) => a + b, 0) / amounts.length;
    const lastTwo = amounts.slice(-2);
    const steady = estimated || amounts.filter(a => Math.abs(a - avg) / avg < 0.2).length / amounts.length >= 0.7 || (list.length >= 3 && Math.abs(lastTwo[0] - lastTwo[1]) / lastTwo[1] < 0.1);
    if (!steady) continue;
    const typical = Math.round(estimated ? amounts[amounts.length - 1] : (amounts.slice(-2).reduce((a, b) => a + b, 0) / 2));
    let next = addDays(last.date, Math.round(freq[0]));
    let guard = 0; while (next < today && guard++ < 400) next = addDays(next, Math.round(freq[0]));
    const o = overrides.get(key);
    const recent = dayDiff(last.date, today) <= freq[0] * 2.2;
    const status = o?.status === 'cancelled' ? 'cancelled' : recent ? 'active' : 'stopped';
    found.push({key, name: (last.merchant || last.description).replace(/\s+\d{6,}.*$/, '').slice(0, 40), amount: Math.round(last.amount * -1), average: typical, frequency: freq[1], count: list.length, last: last.date, next, status, active: status === 'active', estimated,
      annual: Math.round(typical * freq[3]), monthly: Math.round(typical * freq[3] / 12), category: last.category, accountId: last.accountId, overrideId: o?.id});
  }
  // Subscriptions typed in by hand (for example a brand-new one with no history yet).
  for (const m of data.recurring.filter(r => r.kind === 'manual' && !r.income)) {
    const f = FREQS.find(x => x[1] === m.frequency) || FREQS.find(x => x[1] === 'monthly');
    const first = (m.name || '').toLowerCase().split(/\W+/).find(w => w.length >= 3);
    const i = found.findIndex(x => first && (x.key === first || x.name.toLowerCase().includes(first)));
    if (i >= 0) found.splice(i, 1); // the hand-entered one wins over a guess for the same service
    let next = m.nextDate || today; let guard = 0;
    while (next < today && guard++ < 400) next = addDays(next, Math.round(f[0]));
    found.push({key: 'manual:' + m.id, name: m.name, amount: m.amount, average: m.amount, frequency: f[1], count: 0, last: '', next, status: m.status === 'cancelled' ? 'cancelled' : 'active', active: m.status !== 'cancelled', estimated: false, manual: true,
      annual: Math.round(m.amount * f[3]), monthly: Math.round(m.amount * f[3] / 12), category: m.category || 'subscriptions', manualId: m.id});
  }
  return found.sort((a, b) => (b.active - a.active) || b.annual - a.annual);
}

// ---------- regular income (wages, Universal Credit, Carer's Allowance ...)
const INCOME_NAMES = [[/dwp uc|universal credit/i, 'Universal Credit (DWP)'], [/dwp ca|carer/i, "Carer's Allowance (DWP)"], [/dwp pip|\bpip\b/i, 'PIP (DWP)'], [/dwp esa/i, 'ESA (DWP)'], [/child benefit|hmrc cb|chb/i, 'Child Benefit'], [/hmrc/i, 'HMRC'], [/salary|payroll|wages/i, 'Salary']];
function detectIncome(data, period, startDay = data.settings.monthStartDay) {
  const accounts = acctMap(data), groups = new Map(), today = todayISO();
  for (const t of data.transactions) {
    const type = accounts.get(t.accountId)?.type;
    if (t.amount <= 0 || t.kind === 'transfer' || ['loan', 'investment', 'crypto'].includes(type) || t.category === 'interest') continue; // dividends and broker deposits are not regular income
    const key = recKey(t, 2);
    if (!key) continue;
    (groups.get(key) || groups.set(key, []).get(key)).push(t);
  }
  const overrides = new Map(data.recurring.filter(r => r.kind === 'override').map(r => [r.key, r]));
  const range = period ? periodRange(period, startDay) : null;
  const out = [];
  for (const [key, list] of groups) {
    if (list.length < 2) continue;
    list.sort((a, b) => a.date.localeCompare(b.date));
    const gaps = list.slice(1).map((t, i) => dayDiff(list[i].date, t.date)).filter(g => g > 0);
    if (!gaps.length) continue;
    const med = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)];
    const freq = FREQS.find(([d, , tol]) => Math.abs(med - d) <= tol);
    if (!freq) continue;
    const amounts = list.map(t => t.amount), last = list[list.length - 1];
    const typical = Math.round(amounts.slice(-3).reduce((a, b) => a + b, 0) / Math.min(3, amounts.length));
    if (list.length < 3 && amounts.some(a => Math.abs(a - amounts[0]) / amounts[0] > 0.25)) continue;
    let next = addDays(last.date, Math.round(freq[0])); let guard = 0;
    while (next < today && guard++ < 400) next = addDays(next, Math.round(freq[0]));
    const sample = last.merchant || last.description;
    const o = overrides.get('inc:' + key);
    const recent = dayDiff(last.date, today) <= freq[0] * 2.2;
    const status = o?.status === 'cancelled' ? 'cancelled' : recent ? 'active' : 'stopped';
    const item = {key: 'inc:' + key, name: INCOME_NAMES.find(([re]) => re.test(sample))?.[1] || sample.replace(/\s+\d{6,}.*$/, '').slice(0, 40), amount: last.amount, average: typical, frequency: freq[1], count: list.length, last: last.date, next, status, active: status === 'active',
      monthly: Math.round(typical * freq[3] / 12), annual: Math.round(typical * freq[3]), category: last.category, accountId: last.accountId, overrideId: o?.id};
    if (range) item.received = list.filter(t => t.date >= range.from && t.date <= range.to).reduce((s, t) => s + t.amount, 0);
    out.push(item);
  }
  for (const m of data.recurring.filter(r => r.kind === 'manual' && r.income)) {
    const f = FREQS.find(x => x[1] === m.frequency) || FREQS.find(x => x[1] === 'monthly');
    const first = (m.name || '').toLowerCase().split(/\W+/).find(w => w.length >= 3);
    const i = out.findIndex(x => first && x.name.toLowerCase().includes(first));
    if (i >= 0) out.splice(i, 1);
    let next = m.nextDate || today; let guard = 0;
    while (next < today && guard++ < 400) next = addDays(next, Math.round(f[0]));
    out.push({key: 'manual:' + m.id, name: m.name, amount: m.amount, average: m.amount, frequency: f[1], count: 0, last: '', next, status: m.status === 'cancelled' ? 'cancelled' : 'active', active: m.status !== 'cancelled', manual: true, manualId: m.id,
      monthly: Math.round(m.amount * f[3] / 12), annual: Math.round(m.amount * f[3]), category: 'other-income', received: 0});
  }
  return out.sort((a, b) => (b.active - a.active) || b.monthly - a.monthly);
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

// ---------- plain-English overview and look-ahead
const median = xs => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };
// What is typically left over in a complete month (median of up to the last six, so one-off months such as a big purchase do not distort it).
function typicalMonth(data, months = 6) {
  const startDay = data.settings.monthStartDay, now = periodOf(todayISO(), startDay), ctx = makeCtx(data), rows = [];
  for (let i = 1; i <= months; i++) {
    const p = addMonths(now, -i), {from, to} = periodRange(p, startDay), s = summarise(data, from, to, ctx);
    if (s.income > 0 || s.spending > 0) rows.push({period: p, income: s.income, spending: s.spending, saved: s.saved, debt: s.debt, leftOver: s.leftOver});
  }
  const over = rows.filter(r => r.leftOver < 0).length;
  return {months: rows.length, income: median(rows.map(r => r.income)), spending: median(rows.map(r => r.spending)), leftOver: median(rows.map(r => r.leftOver)), average: rows.length ? Math.round(rows.reduce((t, r) => t + r.leftOver, 0) / rows.length) : 0, overspentMonths: over, rows};
}
const pctText = v => (v >= 0 ? '+' : '') + (v * 100).toFixed(1) + '%';
const money = p => (p < 0 ? '-' : '') + '£' + (Math.abs(p) / 100).toLocaleString('en-GB', {minimumFractionDigits: 2, maximumFractionDigits: 2});
function rangeFor(data, kind) {
  const today = todayISO(), startDay = data.settings.monthStartDay;
  if (kind === 'day') return {from: today, to: today, label: 'today'};
  if (kind === 'week') return {from: addDays(today, -6), to: today, label: 'the last 7 days'};
  if (kind === 'year') return {from: today.slice(0, 4) + '-01-01', to: today, label: 'this year'};
  const r = periodRange(periodOf(today, startDay), startDay); return {from: r.from, to: today < r.to ? today : r.to, label: 'this month'};
}
function snapshotChange(data, type, from) {
  const pts = data.snapshots.filter(s => s.byType && s.byType[type] !== undefined).sort((a, b) => a.date.localeCompare(b.date));
  if (pts.length < 2) return null;
  const before = [...pts].reverse().find(s => s.date <= from) || null;
  const base = before || pts[0], last = pts[pts.length - 1];
  if (base === last) return null;
  const v0 = base.byType[type], v1 = last.byType[type];
  return {change: v1 - v0, pct: v0 ? (v1 - v0) / v0 : 0, since: base.date, partial: !before};
}
function overviewReport(data, kind = 'month') {
  const {from, to, label} = rangeFor(data, kind);
  const s = summarise(data, from, to), accounts = acctMap(data);
  const inRange = data.transactions.filter(t => t.date >= from && t.date <= to);
  const sum = f => inRange.filter(f).reduce((t, x) => t + x.amount, 0);
  const isBroker = t => ['investment', 'crypto'].includes(accounts.get(t.accountId)?.type);
  const dividends = sum(t => isBroker(t) && t.category === 'interest' && /dividend/i.test(t.description));
  const interest = sum(t => t.category === 'interest' && !/dividend/i.test(t.description));
  const hs = holdings(data), byType = type => hs.filter(h => accounts.get(h.accountId)?.type === type);
  const portfolio = type => { const list = byType(type), value = list.reduce((t, h) => t + h.value, 0), cost = list.reduce((t, h) => t + h.cost, 0);
    const change24 = type === 'crypto' ? list.reduce((t, h) => { const c = data.prices[h.symbol]?.change24h; return Number.isFinite(c) ? t + h.value - Math.round(h.value / (1 + c)) : t; }, 0) : null;
    return {value, cost, unrealised: value - cost, unrealisedPct: cost ? (value - cost) / cost : 0, change24, window: snapshotChange(data, type, from)}; };
  const crypto = portfolio('crypto'), stocks = portfolio('investment');
  const typical = typicalMonth(data), startDay = data.settings.monthStartDay, now = periodSummary(data, periodOf(todayISO(), startDay), startDay);
  const lines = [];
  const add = (level, text) => lines.push({level, text});
  add('info', `You received ${money(s.income)} ${label}${s.income ? ` and spent ${money(s.spending)}` : ''}${s.saved ? `, put ${money(s.saved)} into savings` : ''}${s.debt ? ` and paid ${money(s.debt)} towards loans` : ''}.`);
  if (dividends > 0) add('good', `You earned ${money(dividends)} from dividends ${label}.`);
  if (interest > 0) add('good', `You earned ${money(interest)} in interest ${label}.`);
  const pf = (name, p, kind24) => {
    if (!p.value) return;
    const w = p.window;
    if (kind === 'day' && p.change24 !== null && Number.isFinite(p.change24)) add(p.change24 >= 0 ? 'good' : 'warn', `Your ${name} ${p.change24 >= 0 ? 'rose' : 'fell'} ${money(Math.abs(p.change24))} in the last 24 hours.`);
    else if (w) add(w.change >= 0 ? 'good' : 'warn', `Your ${name} ${w.change >= 0 ? 'has gone up' : 'has gone down'} ${money(Math.abs(w.change))} (${pctText(w.pct)}) ${w.partial ? 'since ' + w.since + ' (when tracking began)' : label}.`);
    else add('info', `Your ${name} history is still building, so ${label} cannot be measured yet.`);
    add(p.unrealised >= 0 ? 'good' : 'warn', `Overall your ${name} is worth ${money(p.value)} against ${money(p.cost)} paid: an unrealised ${p.unrealised >= 0 ? 'profit' : 'loss'} of ${money(Math.abs(p.unrealised))} (${pctText(p.unrealisedPct)}).`);
  };
  pf('crypto', crypto); pf('stocks', stocks);
  if (typical.months) {
    add(typical.leftOver >= 0 ? 'good' : 'bad', typical.leftOver >= 0 ? `Across your last ${typical.months} complete months you typically have about ${money(typical.leftOver)} unspent at month end.` : `Across your last ${typical.months} complete months you typically overspend by about ${money(-typical.leftOver)} a month.`);
    if (typical.overspentMonths) add('warn', `You spent more than you received in ${typical.overspentMonths} of those ${typical.months} months.`);
  }
  if (!now.complete && now.income + now.spending > 0) {
    const projected = now.income - now.projectedSpending - now.saved - now.debt;
    add(projected >= 0 ? 'good' : 'bad', `This month so far: ${money(now.income)} in, ${money(now.spending)} out. At this pace you will finish with about ${money(projected)} ${projected >= 0 ? 'unspent' : 'overspent'}.`);
  }
  const over = budgetStatus(data, periodOf(todayISO(), startDay), startDay).filter(b => b.status === 'over');
  if (over.length) add('bad', `Over budget on: ${over.map(b => b.name).join(', ')}.`);
  return {kind, from, to, label, income: s.income, spending: s.spending, saved: s.saved, debt: s.debt, leftOver: s.leftOver, dividends, interest, crypto, stocks, typical, lines,
    spendingTooMuch: typical.months ? typical.leftOver < 0 || typical.overspentMonths > typical.months / 2 : false};
}

// Planned future costs, for example site fees that only start in a year's time.
function outlook(data, months = 24) {
  const startDay = data.settings.monthStartDay, typical = typicalMonth(data), accounts = acctMap(data);
  const bal = balances(data);
  const savings = data.accounts.filter(a => !a.archived && ['savings', 'pot'].includes(a.type)).reduce((t, a) => t + Math.max(0, bal[a.id].total), 0);
  const planned = data.recurring.filter(r => r.kind === 'planned' && r.status !== 'cancelled');
  const start = periodOf(todayISO(), startDay), rows = [];
  let cushion = savings;
  for (let i = 1; i <= months; i++) {
    const p = addMonths(start, i), first = periodRange(p, startDay).from;
    const costs = planned.filter(r => r.startDate <= first && (!r.endDate || r.endDate >= first)).reduce((t, r) => t + r.amount, 0);
    cushion += typical.leftOver - costs;
    rows.push({period: p, baseline: typical.leftOver, costs, net: typical.leftOver - costs, cushion});
  }
  const items = planned.map(r => {
    const first = r.startDate, monthsUntil = Math.max(0, Math.round(dayDiff(todayISO(), first) / 30.4));
    const built = savings + typical.leftOver * monthsUntil, covers = r.amount ? built / r.amount : 0;
    const needFor = n => Math.max(0, r.amount * n - savings);
    return {...r, monthsUntil, perYear: r.amount * 12, afterFees: typical.leftOver - r.amount, savedByStart: built, monthsCovered: covers, perMonthFor6: monthsUntil ? Math.ceil(needFor(6) / monthsUntil) : needFor(6), perMonthFor12: monthsUntil ? Math.ceil(needFor(12) / monthsUntil) : needFor(12)};
  });
  return {typical, savings, items, rows, totalMonthly: planned.reduce((t, r) => t + r.amount, 0)};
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

// Accounts whose newest transaction is well behind today: income and spending there is probably incomplete.
function coverage(data) {
  const today = todayISO(), latest = {};
  for (const t of data.transactions) if (!latest[t.accountId] || t.date > latest[t.accountId]) latest[t.accountId] = t.date;
  const days = (a, b) => Math.round((new Date(b) - new Date(a)) / 864e5);
  return data.accounts.filter(a => !['investment', 'crypto', 'loan'].includes(a.type) && !a.parentId).map(a => ({id: a.id, name: a.name, last: latest[a.id] || null, daysBehind: latest[a.id] ? days(latest[a.id], today) : null}))
    .filter(a => a.last === null || a.daysBehind > 10);
}

function dashboard(data, period) {
  const startDay = data.settings.monthStartDay;
  const hist = history(data, 12, startDay);
  const s = periodSummary(data, period, startDay);
  return {
    coverage: coverage(data), period, startDay, summary: s, previous: periodSummary(data, addMonths(period, -1), startDay), history: hist,
    balances: balances(data), netWorth: netWorth(data), netWorthHistory: netWorthHistory(data, 12, startDay),
    budgets: budgetStatus(data, period, startDay), recurring: detectRecurring(data), regularIncome: detectIncome(data, period, startDay), outlook: outlook(data), reports: {day: overviewReport(data, 'day'), week: overviewReport(data, 'week'), month: overviewReport(data, 'month'), year: overviewReport(data, 'year')}, loans: loanReport(data), goals: goalStatus(data),
    holdings: holdings(data), insights: insights(data, period), today: todayISO()
  };
}

module.exports = {categoryTransactions, overviewReport, outlook, typicalMonth, detectIncome, categorise, applyCategories, detectTransfers, unlinkTransfer, holdings, holdingsFromTrades, balances, netWorth, netWorthHistory, summarise, periodSummary, periodRange, periodOf, addMonths, history, budgetStatus, detectRecurring, loanReport, goalStatus, insights, dashboard, todayISO, dayDiff, addDays, SAVINGS_TYPES, SPENDABLE};
