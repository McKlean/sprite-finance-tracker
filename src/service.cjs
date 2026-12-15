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
function previewParsed(store, parsed, key, fileName = '') {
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
  const label = parsed.source === 'pdf' ? 'PDF statement' : parsed.format;
  return {name: fileName, format: label, key, count: list.length + (parsed.cash?.length || 0), from: dates[0] || '', to: dates[dates.length - 1] || '', errors: (parsed.errors || []).length, accountId, reason,
    hint: parsed.source === 'pdf' ? (parsed.meta?.type === 'card' ? 'card ending ' + parsed.meta.last4 : parsed.meta?.accountNumber ? 'account ' + parsed.meta.accountNumber : '') : ''};
}
const previewCSV = (store, text, fileName = '') => previewParsed(store, importers.parseFile(text), importers.fileKey(text), fileName);

function importParsed(store, accountId, parsed, key, fileName = '') {
  const account = store.data.accounts.find(a => a.id === accountId);
  if (!account) throw Error('Choose which account this file belongs to.');
  const meta = {file: fileName, account: account.name, format: parsed.source === 'pdf' ? 'pdf' : parsed.format};
  const result = {format: parsed.source === 'pdf' ? 'PDF statement' : parsed.format, errors: parsed.errors || [], added: 0, skipped: 0, trades: 0, rows: 0};

  if (parsed.format === 'trading212' || parsed.format === 'cryptocom') {
    const platform = parsed.format === 'trading212' ? 'trading212' : 'crypto';
    const known = new Set(store.data.trades.map(t => t.accountId + '|' + t.reference + '|' + t.side + '|' + t.symbol));
    const fresh = [];
    for (const t of parsed.trades) {
      const k = accountId + '|' + t.reference + '|' + t.side + '|' + t.symbol;
      if (t.reference && known.has(k)) continue;
      known.add(k);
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
    const flip = account.invertAmounts && !parsed.signed ? -1 : 1;
    const rows = resolvePots(store, accountId, parsed.rows.map(r => ({...r, accountId, amount: r.amount * flip, balanceAfter: flip === -1 ? undefined : r.balanceAfter})));
    Object.assign(result, store.addImported(rows, meta));
    result.rows = parsed.rows.length;
    // The bank's own balance pins the account to reality, using the newest statement seen so far.
    let anchor = parsed.anchor || null;
    if (!anchor && flip === 1 && account.type !== 'credit') {
      const dated = parsed.rows.filter(r => r.balanceAfter !== undefined);
      if (dated.length) {
        // Files are either newest-first or oldest-first; the newest row's running balance is the current balance.
        const newestFirst = dated[0].date >= dated[dated.length - 1].date;
        const maxDate = dated.reduce((m, r) => r.date > m ? r.date : m, '');
        const sameDay = dated.filter(r => r.date === maxDate);
        const newest = newestFirst ? sameDay[0] : sameDay[sameDay.length - 1];
        anchor = {date: newest.date, balance: newest.balanceAfter};
      }
    }
    if (anchor && store.applyAnchor(accountId, anchor)) result.balanceSet = anchor.balance;
    else store.reanchor(accountId);
  }
  if (key) store.data.importMap[key] = accountId; // next time this file is recognised automatically
  analytics.applyCategories(store.data);
  result.transfersLinked = analytics.detectTransfers(store.data);
  store.backup();
  store.save();
  return result;
}
const importCSV = (store, accountId, text, fileName = '') => importParsed(store, accountId, importers.parseFile(text), importers.fileKey(text), fileName);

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

function applyPrices(store, prices, changes = {}) {
  const at = new Date().toISOString();
  for (const [symbol, gbp] of Object.entries(prices)) store.data.prices[symbol] = {gbp, at, source: 'crypto.com', change24h: changes[symbol]};
  store.save();
}

// Positions from Trading 212 fill in for symbols that have no imported trade history.
function applyT212(store, accountId, result, cash) {
  const at = new Date().toISOString();
  // Live positions replace anything typed in or read from screenshots for this account.
  const keep = store.data.holdings.filter(h => !(h.accountId === accountId && (h.source === 'api' || h.source === 'screenshot')));
  for (const sym of store.data.holdings.filter(h => h.accountId === accountId && h.source === 'screenshot').map(h => h.symbol)) delete store.data.prices[sym];
  const withTrades = new Set(store.data.trades.filter(t => t.accountId === accountId).map(t => t.symbol));
  for (const p of result.positions) {
    if (p.valueGBP !== null && p.quantity > 0) store.data.prices[p.symbol] = {gbp: p.valueGBP / 100 / p.quantity, at, source: 'trading212'};
    // Trade history from a one-year export is often incomplete, so the broker's own quantity and cost win.
    keep.push({id: uid('hold'), accountId, symbol: p.symbol, name: p.name, isin: p.isin, quantity: p.quantity, cost: p.costGBP ?? p.valueGBP ?? 0, source: 'api', currency: p.currency, override: withTrades.has(p.symbol)});
  }
  store.data.holdings = keep;
  store.save();
  if (cash && Number.isFinite(cash.free)) store.setCurrentBalance(accountId, cash.free);
  return result.positions.length;
}

module.exports = {previewParsed, importParsed, previewCSV, importCSV, resolvePots, recategorise, setCategory, applyPrices, applyT212};
