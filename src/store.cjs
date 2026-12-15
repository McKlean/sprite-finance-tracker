// Local, file-backed data store. All money is stored as integer pence.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const defaults = require('./defaults.cjs');

const VERSION = 1;
const uid = (p = 'id') => p + '_' + crypto.randomBytes(6).toString('hex');

function emptyData() {
  return {
    version: VERSION,
    revision: 0,
    settings: {currency: 'GBP', monthStartDay: 1, payday: 25, createdAt: new Date().toISOString(), onboarded: false},
    accounts: [],
    transactions: [],
    categories: defaults.categories.map(c => ({...c})),
    rules: [],
    budgets: [],
    goals: [],
    holdings: [],
    trades: [],
    prices: {},
    snapshots: [],
    recurring: [],
    importLog: [],
    importMap: {}
  };
}

function seedAccounts(data) {
  for (const a of defaults.starterAccounts) data.accounts.push(newAccount(a));
  return data;
}

function newAccount(input) {
  const type = input.type || 'current';
  return {
    id: input.id || uid('acc'),
    name: String(input.name || 'Account').slice(0, 80),
    provider: input.provider || 'other',
    type, // current | credit | savings | pot | loan | investment | crypto | cash
    parentId: input.parentId || null,
    openingBalance: Math.round(input.openingBalance || 0),
    color: input.color || '#939cae',
    interestRate: Number(input.interestRate) || 0,
    overdraftLimit: Math.round(input.overdraftLimit || 0),
    includeInNetWorth: input.includeInNetWorth !== false,
    balanceAnchor: input.balanceAnchor || undefined,
    invertAmounts: !!input.invertAmounts, // statements that list spending as positive numbers (many credit cards)
    archived: !!input.archived,
    loan: type === 'loan' ? {
      principal: Math.round(input.loan?.principal || 0), apr: Number(input.loan?.apr) || 0,
      termMonths: Number(input.loan?.termMonths) || 0, startDate: input.loan?.startDate || '',
      monthlyPayment: Math.round(input.loan?.monthlyPayment || 0), paymentDay: Number(input.loan?.paymentDay) || 1
    } : undefined,
    createdAt: input.createdAt || new Date().toISOString()
  };
}

function migrate(data) {
  const base = emptyData();
  const merged = {...base, ...data, settings: {...base.settings, ...data.settings}};
  for (const key of ['accounts','transactions','categories','rules','budgets','goals','holdings','trades','snapshots','recurring','importLog']) if (!Array.isArray(merged[key])) merged[key] = base[key];
  if (!merged.importMap || typeof merged.importMap !== 'object') merged.importMap = {};
  if (!merged.categories.length) merged.categories = base.categories;
  for (const c of base.categories) if (!merged.categories.some(x => x.id === c.id)) merged.categories.push({...c}); // categories added in newer versions
  merged.version = VERSION;
  return merged;
}

class Store {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'finance-data.sft.json');
    this.backups = path.join(dir, 'backups');
    fs.mkdirSync(this.backups, {recursive: true});
    this.data = this.load();
  }
  load() {
    for (const candidate of [this.file, this.file + '.tmp']) {
      try { return migrate(JSON.parse(fs.readFileSync(candidate, 'utf8'))); } catch {}
    }
    // A corrupt main file is kept aside so nothing is silently lost.
    if (fs.existsSync(this.file)) fs.copyFileSync(this.file, path.join(this.backups, 'corrupt-' + Date.now() + '.json'));
    return seedAccounts(emptyData());
  }
  save() {
    this.data.revision++;
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data));
    fs.renameSync(tmp, this.file);
  }
  // One dated backup per day, newest 30 kept.
  backup() {
    if (!fs.existsSync(this.file)) return null;
    const name = 'backup-' + new Date().toISOString().slice(0, 10) + '.json';
    const target = path.join(this.backups, name);
    if (!fs.existsSync(target)) fs.copyFileSync(this.file, target);
    const old = fs.readdirSync(this.backups).filter(f => f.startsWith('backup-')).sort().reverse().slice(30);
    for (const f of old) fs.rmSync(path.join(this.backups, f), {force: true});
    return target;
  }
  listBackups() { return fs.readdirSync(this.backups).filter(f => f.endsWith('.json')).sort().reverse(); }
  restore(name) {
    if (!/^[\w.-]+\.json$/.test(name)) throw Error('Invalid backup name.');
    const source = path.join(this.backups, name);
    this.data = migrate(JSON.parse(fs.readFileSync(source, 'utf8')));
    this.save();
  }
  export() { return JSON.stringify(this.data, null, 1); }
  replaceAll(json) { this.data = migrate(typeof json === 'string' ? JSON.parse(json) : json); this.save(); }

  // ---- accounts
  upsertAccount(input) {
    const existing = input.id && this.data.accounts.find(a => a.id === input.id);
    if (existing) {
      const next = newAccount({...existing, ...input});
      next.createdAt = existing.createdAt;
      Object.assign(existing, next);
      this.save();
      return existing;
    }
    const account = newAccount(input);
    this.data.accounts.push(account);
    this.save();
    return account;
  }
  deleteAccount(id) {
    const children = this.data.accounts.filter(a => a.parentId === id).map(a => a.id);
    const gone = new Set([id, ...children]);
    this.data.accounts = this.data.accounts.filter(a => !gone.has(a.id));
    this.data.transactions = this.data.transactions.filter(t => !gone.has(t.accountId));
    this.data.holdings = this.data.holdings.filter(h => !gone.has(h.accountId));
    this.data.trades = this.data.trades.filter(t => !gone.has(t.accountId));
    this.save();
  }
  // Pin the account to a balance the bank reported on `date`. Only moves forward in time, so importing an
  // older statement later never undoes a newer one. Returns true when the balance changed.
  applyAnchor(id, {date, balance, source = 'file'}) {
    const account = this.data.accounts.find(a => a.id === id);
    if (!account) throw Error('Unknown account.');
    if (account.balanceAnchor && account.balanceAnchor.date >= date && source !== 'manual') return this.reanchor(id), false;
    account.openingBalance = Math.round(balance) - this.movement(account, date);
    account.balanceAnchor = {date, balance: Math.round(balance), source};
    this.save();
    return true;
  }
  // Everything that moved the account's cash up to `date` (trade settlements count for investment accounts).
  movement(account, date) {
    let m = this.data.transactions.filter(t => t.accountId === account.id && t.date <= date).reduce((s, t) => s + t.amount, 0);
    if (account.type === 'investment') for (const t of this.data.trades) if (t.accountId === account.id && t.date <= date) m += t.side === 'sell' ? t.value : t.side === 'buy' ? -t.value : 0;
    return m;
  }
  // History added behind the anchor must not move the balance the bank told us about.
  reanchor(id) {
    const account = this.data.accounts.find(a => a.id === id);
    if (!account?.balanceAnchor) return;
    const {date, balance} = account.balanceAnchor;
    account.openingBalance = balance - this.movement(account, date);
    this.save();
  }
  // Set the opening balance so the account currently shows `pence`.
  setCurrentBalance(id, pence) {
    const today = new Date(), iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const latest = this.data.transactions.filter(t => t.accountId === id).reduce((m, t) => t.date > m ? t.date : m, iso);
    this.applyAnchor(id, {date: latest, balance: pence, source: 'manual'});
  }

  // ---- transactions
  addTransaction(input) {
    const tx = normaliseTx(input);
    if (!this.data.accounts.some(a => a.id === tx.accountId)) throw Error('Choose an account.');
    this.data.transactions.push(tx);
    this.save();
    return tx;
  }
  updateTransaction(id, patch) {
    const tx = this.data.transactions.find(t => t.id === id);
    if (!tx) throw Error('Transaction not found.');
    Object.assign(tx, normaliseTx({...tx, ...patch, id}));
    this.save();
    return tx;
  }
  deleteTransactions(ids) {
    const gone = new Set(ids);
    this.data.transactions = this.data.transactions.filter(t => !gone.has(t.id));
    this.save();
  }
  // Merge imported rows, skipping ones already present (same account+date+amount+description, counted by occurrence).
  addImported(rows, meta = {}) {
    const seen = new Map();
    for (const t of this.data.transactions) {
      const k = dedupeKey(t);
      seen.set(k, (seen.get(k) || 0) + 1);
    }
    let added = 0, skipped = 0;
    const counts = new Map();
    for (const row of rows) {
      const tx = normaliseTx({...row, imported: true});
      const k = dedupeKey(tx);
      counts.set(k, (counts.get(k) || 0) + 1);
      if (counts.get(k) <= (seen.get(k) || 0)) { skipped++; continue; }
      this.data.transactions.push(tx);
      added++;
    }
    this.data.importLog.unshift({id: uid('imp'), at: new Date().toISOString(), added, skipped, ...meta});
    this.data.importLog = this.data.importLog.slice(0, 100);
    this.save();
    return {added, skipped};
  }

  // ---- generic collections (categories, rules, budgets, goals, recurring)
  upsert(collection, input, prefix) {
    const list = this.data[collection];
    if (!Array.isArray(list)) throw Error('Unknown collection.');
    const existing = input.id && list.find(x => x.id === input.id);
    if (existing) Object.assign(existing, input);
    else list.push({...input, id: input.id || uid(prefix)});
    this.save();
    return existing || list[list.length - 1];
  }
  remove(collection, id) {
    this.data[collection] = this.data[collection].filter(x => x.id !== id);
    this.save();
  }
  setSettings(patch) { Object.assign(this.data.settings, patch); this.save(); }
}

const dedupeKey = t => [t.accountId, t.date, t.amount, (t.description || '').toLowerCase().replace(/\s+/g, ' ').trim()].join('|');

function normaliseTx(input) {
  const date = String(input.date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw Error('Transaction needs a valid date.');
  const amount = Math.round(Number(input.amount));
  if (!Number.isFinite(amount)) throw Error('Transaction needs an amount.');
  return {
    id: input.id || uid('tx'),
    accountId: input.accountId,
    date,
    time: input.time || '',
    amount, // pence, positive = money in
    description: String(input.description || '').trim().slice(0, 200),
    merchant: String(input.merchant || '').trim().slice(0, 120),
    category: input.category || '',
    kind: ['income','expense','transfer'].includes(input.kind) ? input.kind : (amount >= 0 ? 'income' : 'expense'),
    transferId: input.transferId || '',
    notes: String(input.notes || '').slice(0, 500),
    tags: Array.isArray(input.tags) ? input.tags.slice(0, 10) : [],
    balanceAfter: Number.isFinite(input.balanceAfter) ? Math.round(input.balanceAfter) : undefined,
    imported: !!input.imported,
    manualCategory: !!input.manualCategory,
    reference: input.reference || ''
  };
}

module.exports = {Store, emptyData, seedAccounts, newAccount, normaliseTx, uid, dedupeKey, migrate};
