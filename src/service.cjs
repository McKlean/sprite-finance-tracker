// Application operations shared by the Electron main process and the tests.
const importers = require('./importers.cjs');
const analytics = require('./analytics.cjs');
const {uid} = require('./store.cjs');

// Monzo logs a pot transfer only on the main account; mirror it onto a pot account so pots have balances.
function resolvePots(store, accountId, rows) {
  const out = [];
  for (const row of rows) {
    if (!row.potName) { out.push(row); continue; }
    let pot = store.data.accounts.find(a => a.type === 'pot' && a.parentId === accountId && a.name.toLowerCase() === row.potName.toLowerCase());
    if (!pot) pot = store.upsertAccount({name: row.potName, type: 'pot', provider: 'monzo', parentId: accountId, color: '#ff8a80'});
    const transferId = 'trf_' + uid('p').slice(2);
    const {potName, ...main} = row;
    out.push({...main, transferId});
    out.push({...main, accountId: pot.id, amount: -row.amount, transferId, description: 'Transfer ' + (row.amount < 0 ? 'from' : 'to') + ' main account', merchant: ''});
  }
  return out;
}

// What would importing this file do, and which account is it probably for?
function previewCSV(store, text, fileName = '') {
  const parsed = importers.parseFile(text);
  const key = importers.fileKey(text);
  const list = parsed.rows || parsed.trades || [];
  const dates = [...list, ...(parsed.cash || [])].map(r => r.date).sort();
  const accounts = store.data.accounts.filter(a => !a.archived && a.type !== 'pot');
  let accountId = '', reason = '';
  const remembered = store.data.importMap[key];
  if (remembered && accounts.some(a => a.id === remembered)) { accountId = remembered; reason = 'matched from a previous import'; }
  else {
    const byType = type => accounts.filter(a => a.type === type);
    const only = list => list.length === 1 ? list[0].id : '';
    if (parsed.format === 'trading212') accountId = only(byType('investment'));
    else if (parsed.format === 'cryptocom') accountId = only(byType('crypto'));
    else if (parsed.format === 'monzo') accountId = only(accounts.filter(a => a.provider === 'monzo' && ['current', 'credit'].includes(a.type)));
    if (accountId) reason = 'the only ' + parsed.format + ' account';
  }
  return {name: fileName, format: parsed.format, key, count: list.length + (parsed.cash?.length || 0), from: dates[0] || '', to: dates[dates.length - 1] || '', errors: (parsed.errors || []).length, accountId, reason};
}

function importCSV(store, accountId, text, fileName = '') {
  const account = store.data.accounts.find(a => a.id === accountId);
  if (!account) throw Error('Choose which account this file belongs to.');
  const parsed = importers.parseFile(text);
  const meta = {file: fileName, account: account.name, format: parsed.format};
  const result = {format: parsed.format, errors: parsed.errors || [], added: 0, skipped: 0, trades: 0, rows: 0};

  if (parsed.format === 'trading212' || parsed.format === 'cryptocom') {
    const platform = parsed.format === 'trading212' ? 'trading212' : 'crypto';
    const known = new Set(store.data.trades.map(t => t.accountId + '|' + t.reference + '|' + t.side + '|' + t.symbol));
    const fresh = [];
    for (const t of parsed.trades) {
      const key = accountId + '|' + t.reference + '|' + t.side + '|' + t.symbol;
      if (t.reference && known.has(key)) continue;
      known.add(key);
      fresh.push({id: uid('trd'), accountId, platform, ...t});
    }
    store.data.trades.push(...fresh);
    result.trades = fresh.length;
    result.skipped = parsed.trades.length - fresh.length;
    if (parsed.cash?.length) Object.assign(result, store.addImported(parsed.cash.map(c => ({...c, accountId})), meta));
    else store.addImported([], meta);
    store.save();
    if (parsed.format === 'cryptocom') result.note = 'Crypto prices are fetched live in GBP; refresh prices from the Crypto page.';
    result.rows = parsed.trades.length + (parsed.cash?.length || 0);
  } else {
    const flip = account.invertAmounts ? -1 : 1;
    const rows = resolvePots(store, accountId, parsed.rows.map(r => ({...r, accountId, amount: r.amount * flip, balanceAfter: flip === -1 ? undefined : r.balanceAfter})));
    Object.assign(result, store.addImported(rows, meta));
    result.rows = parsed.rows.length;
    // Use the bank's own running balance to fix the opening balance if the account was empty before.
    const dated = parsed.rows.filter(r => r.balanceAfter !== undefined);
    if (dated.length && account.type !== 'credit' && !account.invertAmounts && store.data.transactions.filter(t => t.accountId === accountId).length === result.added && account.openingBalance === 0) {
      // Files are either newest-first or oldest-first; the newest row's running balance is the current balance.
      const newestFirst = dated[0].date >= dated[dated.length - 1].date;
      const maxDate = dated.reduce((m, r) => r.date > m ? r.date : m, '');
      const sameDay = dated.filter(r => r.date === maxDate);
      const newest = newestFirst ? sameDay[0] : sameDay[sameDay.length - 1];
      store.setCurrentBalance(accountId, newest.balanceAfter);
      result.balanceSet = newest.balanceAfter;
    }
  }
  const key = importers.fileKey(text);
  if (key) store.data.importMap[key] = accountId; // next time this file is recognised automatically
  analytics.applyCategories(store.data);
  result.transfersLinked = analytics.detectTransfers(store.data);
  store.backup();
  store.save();
  return result;
}

function recategorise(store, {all = false} = {}) {
  const changed = analytics.applyCategories(store.data, {all});
  const linked = analytics.detectTransfers(store.data);
  store.save();
  return {changed, linked};
}

// Setting a category by hand also offers to remember it as a rule for that merchant.
function setCategory(store, ids, category, {remember = false} = {}) {
  const set = new Set(ids);
  let sample = null;
  for (const t of store.data.transactions) if (set.has(t.id)) { t.category = category; t.manualCategory = true; if (t.kind === 'transfer' && !t.transferId) t.kind = t.amount >= 0 ? 'income' : 'expense'; sample = sample || t; }
  if (remember && sample) {
    const pattern = (sample.merchant || sample.description).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').toLowerCase().slice(0, 30);
    if (pattern && !store.data.rules.some(r => r.pattern === pattern)) store.data.rules.unshift({id: uid('rule'), pattern, category});
    for (const t of store.data.transactions) if (!t.manualCategory && new RegExp(pattern, 'i').test((t.merchant + ' ' + t.description).toLowerCase())) t.category = category;
  }
  store.save();
}

function applyPrices(store, prices) {
  const at = new Date().toISOString();
  for (const [symbol, gbp] of Object.entries(prices)) store.data.prices[symbol] = {gbp, at, source: 'crypto.com'};
  store.save();
}

// Positions from Trading 212 fill in for symbols that have no imported trade history.
function applyT212(store, accountId, result) {
  const at = new Date().toISOString();
  const keep = store.data.holdings.filter(h => !(h.accountId === accountId && h.source === 'api'));
  const withTrades = new Set(store.data.trades.filter(t => t.accountId === accountId).map(t => t.symbol));
  for (const p of result.positions) {
    if (p.valueGBP !== null && p.quantity > 0) store.data.prices[p.symbol] = {gbp: p.valueGBP / 100 / p.quantity, at, source: 'trading212'};
    if (!withTrades.has(p.symbol)) keep.push({id: uid('hold'), accountId, symbol: p.symbol, name: p.name, isin: p.isin, quantity: p.quantity, cost: p.costGBP ?? p.valueGBP ?? 0, source: 'api', currency: p.currency});
  }
  store.data.holdings = keep;
  store.save();
  return result.positions.length;
}

module.exports = {previewCSV, importCSV, resolvePots, recategorise, setCategory, applyPrices, applyT212};
