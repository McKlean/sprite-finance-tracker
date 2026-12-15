// Application shell: state, navigation, forms, transactions, settings and all button actions.
const $ = id => document.getElementById(id);
const call = (m, ...a) => window.sft.call(m, ...a);
const S = {data: null, dash: null, period: null, view: 'overview', tx: {scope: 'period', q: '', account: '', category: '', kind: '', limit: 200, selected: new Set()}, tab: 'general', busy: false};

const icons = {
  summary: '<path d="M4 5h16M4 10h16M4 15h10M4 20h6"/><circle cx="18" cy="17" r="3"/>',
  overview: '<path d="M3 12l9-8 9 8M5 10v10h14V10"/>',
  accounts: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h3"/>',
  transactions: '<path d="M4 6h16M4 12h16M4 18h10"/>',
  budgets: '<circle cx="12" cy="12" r="9"/><path d="M12 3v9l6 4"/>',
  savings: '<path d="M5 11a7 7 0 0114 0v3a4 4 0 01-4 4H9a4 4 0 01-4-4z"/><path d="M12 7v3M9 21h6"/>',
  loan: '<path d="M4 20V10l8-6 8 6v10M9 20v-6h6v6"/>',
  investments: '<path d="M3 17l6-6 4 4 8-9M15 6h6v6"/>',
  crypto: '<circle cx="12" cy="12" r="9"/><path d="M9 8h5a2 2 0 010 4H9m0 0h5.5a2 2 0 010 4H9M9 8v8M11 6v2M11 16v2"/>',
  recurring: '<path d="M4 12a8 8 0 0114-5l2 2M20 12a8 8 0 01-14 5l-2-2M20 4v5h-5M4 20v-5h5"/>',
  reports: '<path d="M5 4h14v16H5zM9 9h6M9 13h6M9 17h3"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>'
};
const views = {
  overview: {title: 'Overview', sub: 'Everything at a glance', render: () => overview(), period: true},
  summary: {title: 'Summary', sub: 'Plain-English look at earnings, spending and what is coming', render: () => summaryView()},
  accounts: {title: 'Accounts', sub: 'Santander, NatWest, Monzo, loan and investments', render: () => accountsView(), period: true},
  transactions: {title: 'Transactions', sub: 'Every payment in and out', render: () => transactionsView(), period: true},
  budgets: {title: 'Budgets', sub: 'Spending limits by category', render: () => budgetsView(), period: true},
  savings: {title: 'Savings', sub: 'Pots, goals and savings rate', render: () => savingsView(), period: true},
  loan: {title: 'Loan', sub: 'Balance, interest and payoff forecast', render: () => loanView()},
  investments: {title: 'Trading 212', sub: 'Stocks, ETFs and dividends', render: () => portfolioView('investment')},
  crypto: {title: 'Crypto.com', sub: 'Coins, cost and live prices', render: () => portfolioView('crypto')},
  recurring: {title: 'Subscriptions & bills', sub: 'Detected regular payments', render: () => recurringView()},
  reports: {title: 'Reports', sub: '12-month history and exports', render: () => reportsView(), period: true},
  settings: {title: 'Settings', sub: 'Categories, rules, keys and backups', render: () => settingsView()}
};

// ---------- loading and rendering
async function reload() {
  S.data = await call('data');
  S.dash = await call('dashboard', S.period);
  S.period = S.dash.period;
  render();
}
function render() {
  const v = views[S.view];
  $('menu').innerHTML = Object.entries(views).map(([id, x]) => `<button data-act="go" data-view="${id}" class="${id === S.view ? 'active' : ''}"><svg viewBox="0 0 24 24">${icons[id]}</svg>${x.title}${id === 'transactions' && uncategorised() ? `<span class="count">${uncategorised()}</span>` : ''}</button>`).join('');
  const nw = S.dash.netWorth.net;
  $('nw-badge').textContent = 'NET ' + compact(nw);
  $('topbar').innerHTML = `<div><h1>${v.title}</h1><div class="sub">${v.sub}</div></div>${v.period ? `<div class="period right"><button class="small" data-act="period" data-d="-1" aria-label="Previous period">‹</button><b>${monthLabel(S.period, true)}${S.data.settings.monthStartDay > 1 ? ' <span class="muted">(from ' + S.data.settings.monthStartDay + ')</span>' : ''}</b><button class="small" data-act="period" data-d="1" aria-label="Next period">›</button><button class="small subtle" data-act="period-now">Today</button></div>` : '<span class="right"></span>'}<button class="primary" data-act="add-tx">+ Transaction</button><button data-act="import-any">Import statements</button>`;
  const scroll = $('content').scrollTop;
  $('content').innerHTML = v.render();
  $('content').scrollTop = scroll;
}
const uncategorised = () => S.data.transactions.filter(t => t.category === 'uncategorised').length;
const shiftPeriod = (p, n) => { const [y, m] = p.split('-').map(Number); const t = y * 12 + m - 1 + n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };

function toast(text, error) {
  const el = document.createElement('div');
  el.className = 'toast' + (error ? ' err' : '');
  el.setAttribute('role', 'status');
  el.textContent = text;
  $('toast-host').append(el);
  setTimeout(() => el.remove(), error ? 7000 : 3500);
}
async function run(fn, done) {
  if (S.busy) return;
  S.busy = true;
  try { const r = await fn(); await reload(); if (done) toast(typeof done === 'function' ? done(r) : done); return r; }
  catch (e) { toast(String(e.message || e).replace(/^Error invoking remote method 'sft': Error: /, ''), true); }
  finally { S.busy = false; }
}

// ---------- generic form dialog
function form(title, fields, values = {}, {submit = 'Save', danger} = {}) {
  return new Promise(resolve => {
    const d = $('dialog');
    const input = f => {
      const v = values[f.name] ?? f.default ?? '';
      const attrs = `name="${f.name}" ${f.required ? 'required' : ''}`;
      if (f.type === 'select') return `<select ${attrs}>${f.options.map(([val, label]) => `<option value="${esc(val)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select>`;
      if (f.type === 'textarea') return `<textarea ${attrs}>${esc(v)}</textarea>`;
      if (f.type === 'checkbox') return `<input type="checkbox" ${attrs} ${v ? 'checked' : ''}>`;
      if (f.type === 'money') return `<input ${attrs} type="number" step="0.01" value="${v === '' ? '' : (v / 100).toFixed(2)}">`;
      if (f.type === 'number') return `<input ${attrs} type="number" step="${f.step || 'any'}" value="${esc(v)}">`;
      return `<input ${attrs} type="${f.type || 'text'}" value="${esc(v)}" ${f.type === 'password' ? 'autocomplete="off"' : ''}>`;
    };
    d.innerHTML = `<form method="dialog"><header>${esc(title)}</header><div class="body">${fields.map(f => f.type === 'note' ? `<p class="hint">${f.text}</p>` : f.type === 'checkbox' ? `<label class="field check">${input(f)} ${esc(f.label)}</label>` : `<label class="field">${esc(f.label)}${input(f)}${f.hint ? `<span class="hint">${f.hint}</span>` : ''}</label>`).join('')}</div><footer>${danger ? `<button type="button" class="danger" data-x="danger" style="margin-right:auto">${esc(danger)}</button>` : ''}<button type="button" data-x="cancel">Cancel</button><button class="primary" value="ok">${esc(submit)}</button></footer></form>`;
    let result = null;
    const finish = v => { result = v; d.close(); };
    d.querySelector('[data-x=cancel]').onclick = () => finish(null);
    const dg = d.querySelector('[data-x=danger]'); if (dg) dg.onclick = () => finish('danger');
    d.querySelector('form').onsubmit = e => {
      e.preventDefault();
      const out = {};
      for (const f of fields) {
        if (f.type === 'note') continue;
        const el = d.querySelector(`[name="${f.name}"]`);
        out[f.name] = f.type === 'checkbox' ? el.checked : f.type === 'money' ? (el.value === '' ? 0 : Math.round(parseFloat(el.value) * 100)) : f.type === 'number' ? (el.value === '' ? 0 : parseFloat(el.value)) : el.value.trim();
      }
      finish(out);
    };
    d.onclose = () => resolve(result);
    d.showModal();
    d.querySelector('input:not([type=checkbox]),select,textarea')?.focus();
  });
}
// All transactions behind one category's spending this period, each with a category picker.
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
async function budgetForm(b) {
  const yearly = b?.period === 'yearly';
  const r = await form(b ? 'Edit budget' : 'New budget', [
    {name: 'category', label: 'Category', type: 'select', options: categoryOptions(['expense'])},
    {name: 'period', label: 'How often is it paid?', type: 'select', options: [['monthly', 'Monthly'], ['yearly', 'Once a year (set aside monthly)']]},
    {name: 'amount', label: 'Amount (£) per month, or per year if yearly', type: 'money', required: true},
    {name: 'dueMonth', label: 'Yearly bills: month it is usually paid', type: 'select', options: [['', 'Not sure / calendar year'], ...MONTH_NAMES.map((m, i) => [String(i + 1), m])]},
    {type: 'note', text: 'A yearly budget is divided by 12 for your monthly plan, but it is measured across its own 12 months, so a bill paid once does not look like overspending, and quiet months do not look like savings.'}],
    {category: b?.category, period: b?.period || 'monthly', amount: yearly ? b.annual : b?.monthly, dueMonth: b?.dueMonth ? String(b.dueMonth) : ''}, b ? {danger: 'Delete'} : {});
  if (r === 'danger') return run(() => call('remove', 'budgets', b.id));
  if (!r) return;
  if (S.data.budgets.some(x => x.id !== b?.id && x.category === r.category)) return toast('There is already a budget for that category. Edit or delete that one instead.', true);
  const doc = r.period === 'yearly' ? {period: 'yearly', annual: r.amount, monthly: Math.round(r.amount / 12), dueMonth: r.dueMonth ? +r.dueMonth : 0} : {period: 'monthly', annual: 0, monthly: r.amount, dueMonth: 0};
  await run(() => call('upsert', 'budgets', {...(b || {}), category: r.category, ...doc}, 'bud'), b ? 'Saved' : 'Budget added');
}

async function categoryDrill(category, name) {
  const d = $('dialog'), period = S.period;
  let remember = true;
  const draw = async () => {
    const list = await call('cat-tx', period, category);
    const total = list.reduce((t, x) => t + x.value, 0), acct = id => S.data.accounts.find(a => a.id === id)?.name || '?';
    d.innerHTML = `<form method="dialog"><header>${esc(name)} · ${esc(monthLabel(period, true))} · ${gbp(total)}</header>
      <div class="body"><label class="field check"><input type="checkbox" id="drill-remember" ${remember ? 'checked' : ''}> Remember: also use the new category for similar transactions in future</label>
      ${list.length ? `<table><tr><th>Date</th><th>Payment</th><th>Account</th><th>Category</th><th class="num">Amount</th></tr>${list.map(x => `<tr><td class="muted" style="white-space:nowrap">${fmtDate(x.date)}</td><td><div>${esc(x.merchant || x.description)}</div>${x.merchant && x.description !== x.merchant ? `<div class="muted" style="font-size:11px">${esc(x.description.slice(0, 80))}</div>` : ''}</td><td class="muted">${esc(acct(x.accountId))}</td>
        <td><select class="cat" data-drill="${x.id}" aria-label="Category">${categoryOptions().map(([v, l]) => `<option value="${v}" ${v === x.category ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></td><td class="num">${gbp(x.value)}</td></tr>`).join('')}</table>` : '<p class="hint">Nothing left in this category for this period.</p>'}</div>
      <footer><button class="primary" value="ok">Done</button></footer></form>`;
    d.querySelector('#drill-remember')?.addEventListener('change', e => { remember = e.target.checked; });
    d.querySelectorAll('[data-drill]').forEach(sel => sel.addEventListener('change', async () => {
      try { await call('tx-category', [sel.dataset.drill], sel.value, remember); await reload(); await draw(); toast('Category updated'); }
      catch (e) { toast(String(e.message || e), true); }
    }));
  };
  d.style.width = 'min(900px,94vw)';
  d.addEventListener('close', () => { d.style.width = ''; }, {once: true});
  await draw();
  if (!d.open) d.showModal();
}

function message(title, html) {
  return new Promise(resolve => {
    const d = $('dialog');
    d.innerHTML = `<form method="dialog"><header>${esc(title)}</header><div class="body">${html}</div><footer><button class="primary" value="ok">OK</button></footer></form>`;
    d.onclose = () => resolve();
    d.showModal();
  });
}
const confirmBox = async (title, text, ok = 'Delete') => (await form(title, [{type: 'note', text}], {}, {submit: ok})) !== null;

const accountOptions = (filter = () => true) => S.data.accounts.filter(a => !a.archived && filter(a)).map(a => [a.id, a.name + (a.type === 'pot' ? ' (pot)' : '')]);
const categoryOptions = (kinds) => S.data.categories.filter(c => !kinds || kinds.includes(c.kind)).map(c => [c.id, c.name]);

// ---------- transactions view
function txScope() {
  const t = S.tx, today = S.dash.today;
  const {from, to} = S.dash.summary;
  return {period: [from, to], last30: [addDaysClient(today, -30), today], last90: [addDaysClient(today, -90), today], year: [today.slice(0, 4) + '-01-01', today], all: ['0000-01-01', '9999-12-31']}[t.scope];
}
function filteredTx() {
  const t = S.tx, [from, to] = txScope(), q = t.q.toLowerCase();
  return S.data.transactions.filter(x => x.date >= from && x.date <= to && (!t.account || x.accountId === t.account) && (!t.category || x.category === t.category) &&
    (!t.kind || (t.kind === 'in' ? x.amount > 0 && x.kind !== 'transfer' : t.kind === 'out' ? x.amount < 0 && x.kind !== 'transfer' : t.kind === 'transfer' ? x.kind === 'transfer' : x.category === 'uncategorised')) &&
    (!q || (x.description + ' ' + x.merchant + ' ' + x.notes).toLowerCase().includes(q))).sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
}
function transactionsView() {
  const t = S.tx, list = filteredTx(), shown = list.slice(0, t.limit);
  const inn = list.filter(x => x.amount > 0 && x.kind !== 'transfer').reduce((s, x) => s + x.amount, 0), out = list.filter(x => x.amount < 0 && x.kind !== 'transfer').reduce((s, x) => s + x.amount, 0);
  const opt = (v, cur, label) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${esc(label)}</option>`;
  return `<div class="toolbar"><input type="search" id="tx-q" placeholder="Search description, merchant, notes…" value="${esc(t.q)}" aria-label="Search">
    <select data-change="tx-scope" aria-label="Date range">${opt('period', t.scope, 'This period')}${opt('last30', t.scope, 'Last 30 days')}${opt('last90', t.scope, 'Last 90 days')}${opt('year', t.scope, 'This year')}${opt('all', t.scope, 'All time')}</select>
    <select data-change="tx-account" aria-label="Account"><option value="">All accounts</option>${S.data.accounts.map(a => opt(a.id, t.account, a.name)).join('')}</select>
    <select data-change="tx-category" aria-label="Category"><option value="">All categories</option>${S.data.categories.map(c => opt(c.id, t.category, c.name)).join('')}</select>
    <select data-change="tx-kind" aria-label="Type">${opt('', t.kind, 'All types')}${opt('in', t.kind, 'Money in')}${opt('out', t.kind, 'Money out')}${opt('transfer', t.kind, 'Transfers')}${opt('unc', t.kind, 'Uncategorised')}</select>
    <span class="muted right">${list.length} transactions · <span class="pos">${gbp(inn)}</span> in · <span class="neg">${gbp(out)}</span> out</span></div>
  ${t.selected.size ? `<div class="toolbar card" style="padding:10px 14px"><b>${t.selected.size} selected</b><select id="bulk-cat">${categoryOptions().map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select><button class="small primary" data-act="bulk-cat">Set category</button><button class="small danger" data-act="bulk-delete">Delete</button><button class="small subtle" data-act="bulk-clear">Clear</button></div>` : ''}
  <div class="card" style="padding:0"><div class="scroll" style="max-height:calc(100vh - 230px)">${shown.length ? `<table><tr><th style="width:30px"><input type="checkbox" data-change="tx-all" aria-label="Select all"></th><th>Date</th><th>Description</th><th>Account</th><th>Category</th><th class="num">Amount</th><th></th></tr>${shown.map(x => {
    const a = acctById(x.accountId), tr = x.kind === 'transfer';
    return `<tr><td><input type="checkbox" data-change="tx-sel" data-id="${x.id}" ${t.selected.has(x.id) ? 'checked' : ''} aria-label="Select"></td><td class="muted" style="white-space:nowrap">${fmtDate(x.date)}</td><td><div>${esc(x.merchant || x.description)}</div>${x.merchant && x.description !== x.merchant ? `<div class="muted" style="font-size:11px">${esc(x.description.slice(0, 80))}</div>` : ''}${x.notes ? `<div class="muted" style="font-size:11px">📝 ${esc(x.notes)}</div>` : ''}</td><td><span class="dot" style="background:${a?.color || '#555'}"></span>${esc(a?.name || '?')}</td><td>${tr ? `<span class="pill">↔ transfer</span>` : `<select class="cat" data-change="tx-cat" data-id="${x.id}" aria-label="Category">${categoryOptions().map(([v, l]) => `<option value="${v}" ${v === x.category ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`}</td><td class="num ${x.amount < 0 ? '' : 'pos'}">${gbp(x.amount)}</td><td class="num"><button class="small subtle" data-act="edit-tx" data-id="${x.id}">Edit</button></td></tr>`;
  }).join('')}</table>${list.length > shown.length ? `<div style="padding:14px;text-align:center"><button data-act="more-tx">Show more (${list.length - shown.length} left)</button></div>` : ''}` : empty('No transactions match', 'Change the filters or import a statement.')}</div></div>`;
}

async function txForm(existing) {
  const typeOpts = [['expense', 'Money out'], ['income', 'Money in']];
  const v = existing ? {...existing, direction: existing.amount >= 0 ? 'income' : 'expense', abs: Math.abs(existing.amount)} : {date: S.dash.today, direction: 'expense', accountId: S.data.accounts.find(a => a.type === 'current')?.id};
  const r = await form(existing ? 'Edit transaction' : 'Add transaction', [
    {name: 'date', label: 'Date', type: 'date', required: true}, {name: 'accountId', label: 'Account', type: 'select', options: accountOptions()},
    {name: 'direction', label: 'Type', type: 'select', options: typeOpts}, {name: 'abs', label: 'Amount (£)', type: 'money', required: true},
    {name: 'description', label: 'Description', required: true}, {name: 'category', label: 'Category (blank = automatic)', type: 'select', options: [['', 'Automatic'], ...categoryOptions()]},
    {name: 'notes', label: 'Notes', type: 'textarea'}], v, {danger: existing ? 'Delete' : null});
  if (r === null) return;
  if (r === 'danger') { if (await confirmBox('Delete transaction', 'This cannot be undone (a backup is made daily).')) await run(() => call('tx-delete', [existing.id]), 'Deleted'); return; }
  const amount = r.direction === 'expense' ? -Math.abs(r.abs) : Math.abs(r.abs);
  const payload = {date: r.date, accountId: r.accountId, amount, description: r.description, notes: r.notes, category: r.category, manualCategory: !!r.category};
  if (existing) await run(() => call('tx-update', existing.id, payload), 'Saved'); else await run(() => call('tx-add', payload), 'Transaction added');
}

// ---------- settings view
function settingsView() {
  const st = S.data.settings, tabs = [['general', 'General'], ['categories', 'Categories'], ['rules', 'Rules'], ['connections', 'Connections'], ['data', 'Data & backups']];
  const tabBar = `<div class="tabs">${tabs.map(([id, l]) => `<button data-act="tab" data-tab="${id}" class="${S.tab === id ? 'active' : ''}">${l}</button>`).join('')}</div>`;
  let body = '';
  if (S.tab === 'general') body = card('Budget month', `<p class="hint">If you are paid on the 25th, set the month to start on day 25 so each “month” runs payday to payday. Use 1 for calendar months.</p><div class="row"><label class="field">Month starts on day<input type="number" id="set-start" min="1" max="28" value="${st.monthStartDay}"></label><button data-act="save-start" style="margin-top:18px">Save</button></div>`) +
    card('Categorisation', `<p class="hint">Re-run categorisation after changing rules. Categories you set by hand are never overwritten.</p><div class="row"><button data-act="recat">Categorise new / uncategorised</button><button data-act="recat-all">Re-categorise everything</button></div>`);
  if (S.tab === 'categories') body = card('Categories', `<table><tr><th>Name</th><th>Kind</th><th class="num">Transactions</th><th></th></tr>${S.data.categories.map(c => `<tr><td><span class="dot" style="background:${c.color}"></span>${esc(c.name)}</td><td><span class="pill">${c.kind}</span></td><td class="num">${S.data.transactions.filter(t => t.category === c.id).length}</td><td class="num"><button class="small subtle" data-act="edit-category" data-id="${c.id}">Edit</button></td></tr>`).join('')}</table>`, '<button class="small" data-act="add-category">+ Category</button>');
  if (S.tab === 'rules') body = card('Your rules (checked before the built-in ones)', S.data.rules.length ? `<table><tr><th>If description matches</th><th>Category</th><th></th></tr>${S.data.rules.map(r => `<tr><td><code>${esc(r.pattern)}</code></td><td>${esc(catName(r.category))}</td><td class="num"><button class="small subtle" data-act="edit-rule" data-id="${r.id}">Edit</button></td></tr>`).join('')}</table>` : empty('No rules yet', 'Changing a transaction’s category in the Transactions list can create one for you.'), '<button class="small" data-act="add-rule">+ Rule</button>');
  if (S.tab === 'connections') body = connectionsCard();
  if (S.tab === 'data') body = dataCard();
  return tabBar + `<div class="grid">${body}</div>`;
}
function connectionsCard() {
  return card('How each provider connects', `<table><tr><th>Provider</th><th>Method</th><th>Status</th></tr>
  <tr><td>Santander</td><td>CSV / statement export from online banking</td><td><span class="pill good">supported</span></td></tr>
  <tr><td>NatWest (×2)</td><td>CSV export from online banking</td><td><span class="pill good">supported</span></td></tr>
  <tr><td>Monzo + pots</td><td>CSV export from the app (Account → Statements). Pot transfers create and fill your pots</td><td><span class="pill good">supported</span></td></tr>
  <tr><td>Trading 212</td><td>History CSV export, plus live positions with a read-only API key</td><td><span class="pill good">supported</span></td></tr>
  <tr><td>Crypto.com</td><td>Transaction CSV export, plus live GBP prices (public data, no key)</td><td><span class="pill good">supported</span></td></tr></table>
  <p class="hint">UK banks do not give individuals direct API access without being a regulated provider, so statement import is the dependable route for Santander and NatWest. Nothing here can move money or place trades.</p>
  <div class="row"><button data-act="t212-keys">Trading 212 API key…</button></div>`);
}
function dataCard() {
  return card('Backups', `<p class="hint">A backup is made automatically every day (last 30 kept) and before every import or restore. Data lives in <code>%APPDATA%\\sprite-finance-tracker\\data</code>.</p>
  <div class="row" style="flex-wrap:wrap"><button data-act="backup-now">Back up now</button><button data-act="backups">Restore a backup…</button><button data-act="export-data">Export everything…</button><button data-act="import-data">Restore from export…</button><button data-act="export-tx">Export transactions CSV</button></div>`) +
    card('Danger zone', `<p class="hint">Removes all your data and goes back to the starter accounts. A backup is made first.</p><button class="danger" data-act="reset">Reset all data…</button>`) +
    card('About', `<dl class="kv"><dt>Version</dt><dd id="about-version">…</dd><dt>Transactions</dt><dd>${S.data.transactions.length}</dd><dt>Trades</dt><dd>${S.data.trades.length}</dd><dt>Imports</dt><dd>${S.data.importLog.length}</dd></dl>`);
}

// ---------- import
async function importFiles(accountId) {
  const files = await call('import-pick');
  if (files.length) await importJobs(files.map(file => ({accountId, file})));
}
async function importJobs(jobs) {
  const lines = [];
  for (const {accountId, file: f} of jobs) {
    try {
      const r = await call('import-run', accountId, f);
      lines.push(`<p><b>${esc(f.name)}</b> <span class="pill">${esc(r.format)}</span> → ${esc(acctById(accountId)?.name || '')}<br>${r.trades ? `${r.trades} trades added · ` : ''}${r.added} transactions added, ${r.skipped} duplicates skipped${r.transfersLinked ? `, ${r.transfersLinked} transfers linked` : ''}${r.balanceSet !== undefined ? `<br>Balance set to ${gbp(r.balanceSet)} from the file.` : ''}${r.errors.length ? `<br><span class="warn">${r.errors.length} rows could not be read (first: line ${r.errors[0].line}, ${esc(r.errors[0].reason)})</span>` : ''}${r.note ? `<br><span class="muted">${esc(r.note)}</span>` : ''}</p>`);
    } catch (e) { lines.push(`<p><b>${esc(f.name)}</b><br><span class="neg">${esc(String(e.message).replace(/^Error invoking remote method 'sft': Error: /, ''))}</span></p>`); }
  }
  await reload();
  await message('Import finished', lines.join(''));
}
// Pick files first; the app works out the format and (usually) the account, and remembers your answer.
async function pickAccountThenImport(filter) {
  const files = await call('import-pick');
  if (!files.length) return;
  const previews = [];
  for (const f of files) {
    try { previews.push({file: f, p: await call('import-preview', f)}); }
    catch (e) { previews.push({file: f, error: String(e.message).replace(/^Error invoking remote method 'sft': Error: /, '')}); }
  }
  const good = previews.filter(x => !x.error);
  const lines = previews.filter(x => x.error).map(x => `<b>${esc(x.file.name)}</b>: <span class="neg">${esc(x.error)}</span>`);
  if (!good.length) return message('Nothing to import', lines.join('<br>'));
  const options = [['', 'Choose account…'], ...accountOptions(filter || (a => a.type !== 'pot')), ['__new__', '+ New account…']];
  const fields = good.map((x, i) => ({name: 'f' + i, label: `${x.file.name} · ${x.p.format}${x.p.hint ? ' (' + x.p.hint + ')' : ''} · ${x.p.count} rows${x.p.from ? ` · ${fmtDate(x.p.from)} to ${fmtDate(x.p.to)}` : ''}${x.p.reason ? ` · ${x.p.reason}` : ''}`, type: 'select', required: true, options}));
  const values = Object.fromEntries(good.map((x, i) => ['f' + i, x.p.accountId]));
  const r = await form('Import ' + good.length + ' file' + (good.length === 1 ? '' : 's'), [...(lines.length ? [{type: 'note', text: lines.join('<br>')}] : []), ...fields, {type: 'note', text: 'The format is detected automatically. Your choice is remembered, so the next statement from the same account needs no questions.'}], values, {submit: 'Import'});
  if (!r) return;
  const jobs = [];
  for (let i = 0; i < good.length; i++) {
    let id = r['f' + i];
    if (id === '__new__') {
      const n = await newAccountQuick(good[i].file.name, good[i].p.format);
      if (!n) continue;
      id = n.id;
    }
    jobs.push({accountId: id, file: good[i].file});
  }
  await importJobs(jobs);
}
async function newAccountQuick(fileName, format) {
  const guess = {trading212: 'investment', cryptocom: 'crypto'}[format] || 'current';
  const r = await form('New account for ' + fileName, [{name: 'name', label: 'Name', required: true, default: fileName.replace(/\.[^.]+$/, '')}, {name: 'type', label: 'Type', type: 'select', options: Object.entries(typeLabel).filter(([k]) => k !== 'pot'), default: guess}, {name: 'provider', label: 'Provider', type: 'select', options: Object.entries(provLabel), default: {monzo: 'monzo', trading212: 'trading212', cryptocom: 'cryptocom'}[format] || 'other'}, {name: 'invertAmounts', label: 'Statements list spending as positive numbers (common for credit cards)', type: 'checkbox'}], {type: guess});
  if (!r) return null;
  try { return await call('account-save', {name: r.name, type: r.type, provider: r.provider, invertAmounts: r.invertAmounts, color: '#939cae'}); } catch (e) { toast(e.message, true); return null; }
}

// ---------- account forms
async function accountForm(a, preset = {}) {
  const base = a || {type: 'current', provider: 'other', color: '#939cae', ...preset};
  const loan = a?.type === 'loan' || preset.type === 'loan';
  const fields = [
    {name: 'name', label: 'Name', required: true},
    ...(a ? [] : [{name: 'type', label: 'Type', type: 'select', options: Object.entries(typeLabel).filter(([k]) => k !== 'pot')}]),
    {name: 'provider', label: 'Provider', type: 'select', options: Object.entries(provLabel)},
    {name: 'color', label: 'Colour', type: 'color'},
    {name: 'interestRate', label: 'Interest rate AER % (savings)', type: 'number'},
    ...(loan ? [{name: 'principal', label: 'Original loan amount (£)', type: 'money'}, {name: 'apr', label: 'APR %', type: 'number'}, {name: 'monthlyPayment', label: 'Monthly payment (£)', type: 'money'}, {name: 'termMonths', label: 'Term (months)', type: 'number'}] : []),
    {name: 'includeInNetWorth', label: 'Include in net worth', type: 'checkbox'},
    ...(a?.type !== 'investment' && a?.type !== 'crypto' ? [{name: 'invertAmounts', label: 'This account’s statements list spending as positive numbers (common for credit cards)', type: 'checkbox'}] : [])
  ];
  const r = await form(a ? 'Edit ' + a.name : 'New account', fields, {...base, ...base.loan, includeInNetWorth: base.includeInNetWorth !== false}, {danger: a ? 'Delete account' : null});
  if (r === null) return;
  if (r === 'danger') { if (await confirmBox('Delete ' + a.name, `This removes the account${a.type !== 'pot' ? ', its pots' : ''} and all ${S.data.transactions.filter(t => t.accountId === a.id).length} of its transactions.`)) await run(() => call('account-delete', a.id), 'Account deleted'); return; }
  const type = a?.type || r.type;
  const payload = {...(a || {}), name: r.name, type, provider: r.provider, color: r.color, interestRate: r.interestRate, includeInNetWorth: r.includeInNetWorth, invertAmounts: !!r.invertAmounts};
  if (type === 'loan') payload.loan = {principal: r.principal, apr: r.apr, monthlyPayment: r.monthlyPayment, termMonths: r.termMonths};
  await run(() => call('account-save', payload), 'Saved');
}
async function setBalance(id) {
  const a = acctById(id), cur = S.dash.balances[id].cash, owes = ['loan', 'credit'].includes(a.type);
  const r = await form('Set balance: ' + a.name, [{name: 'v', label: owes ? 'Amount you owe today (£)' : 'Current balance (£)', type: 'money', required: true}, {type: 'note', text: owes ? 'Enter what you owe as a positive number.' : 'This adjusts the opening balance so the account matches your bank today. It does not add a transaction.'}], {v: owes ? Math.max(0, -cur) : cur});
  if (r) await run(() => call('account-balance', id, owes ? -Math.abs(r.v) : r.v), 'Balance updated');
}

// ---------- actions
const acts = {
  go: el => { S.view = el.dataset.view; if (S.view === 'settings') call('version').then(v => { const e = $('about-version'); if (e) e.textContent = v; }); render(); },
  period: async el => { S.period = shiftPeriod(S.period, +el.dataset.d); S.dash = await call('dashboard', S.period); render(); },
  'period-now': async () => { S.period = null; S.dash = await call('dashboard'); S.period = S.dash.period; render(); },
  tab: el => { S.tab = el.dataset.tab; render(); if (S.tab === 'data') call('version').then(v => { const e = $('about-version'); if (e) e.textContent = v; }); },
  'drill': el => categoryDrill(el.dataset.cat, el.dataset.name),
  'add-tx': () => txForm(),
  'edit-tx': el => txForm(S.data.transactions.find(t => t.id === el.dataset.id)),
  'more-tx': () => { S.tx.limit += 300; render(); },
  'bulk-clear': () => { S.tx.selected.clear(); render(); },
  'bulk-cat': async () => { const cat = $('bulk-cat').value, ids = [...S.tx.selected]; S.tx.selected.clear(); await run(() => call('tx-category', ids, cat, false), 'Category updated'); },
  'bulk-delete': async () => { const ids = [...S.tx.selected]; if (await confirmBox('Delete ' + ids.length + ' transactions', 'This cannot be undone.')) { S.tx.selected.clear(); await run(() => call('tx-delete', ids), 'Deleted'); } },
  'view-account': el => { S.tx.account = el.dataset.id; S.tx.scope = 'all'; S.view = 'transactions'; render(); },
  import: el => importFiles(el.dataset.id),
  'import-any': () => pickAccountThenImport(),
  'import-type': el => pickAccountThenImport(a => a.type === el.dataset.type),
  'add-account': () => accountForm(null),
  'edit-account': el => accountForm(acctById(el.dataset.id)),
  'add-pot': async el => { const r = await form('New pot', [{name: 'name', label: 'Pot name', required: true}, {name: 'balance', label: 'Current balance (£)', type: 'money'}]); if (r) await run(async () => { const pot = await call('account-save', {name: r.name, type: 'pot', provider: 'monzo', parentId: el.dataset.id, color: '#ff8a80'}); if (r.balance) await call('account-balance', pot.id, r.balance); }, 'Pot added'); },
  'set-balance': el => setBalance(el.dataset.id),
  'add-budget': () => budgetForm(null),
  'edit-budget': el => budgetForm(S.data.budgets.find(x => x.id === el.dataset.id)),

  'suggest-budgets': async () => {
    const h = S.dash.history.slice(-4, -1), months = Math.max(1, h.filter(x => x.count).length);
    const tot = {}; for (const x of h) for (const [k, v] of Object.entries(x.byCategory)) tot[k] = (tot[k] || 0) + v;
    const picks = Object.entries(tot).map(([k, v]) => [k, Math.round(v / months / 500) * 500]).filter(([k, v]) => v >= 1000 && !S.data.budgets.some(b => b.category === k) && catById(k)?.kind === 'expense');
    if (!picks.length) return toast('Not enough history yet to suggest budgets.', true);
    if (await confirmBox('Create ' + picks.length + ' budgets?', 'Each uses your average spend over the last ' + months + ' month(s), rounded to £5:<br>' + picks.map(([k, v]) => `${esc(catName(k))} ${gbp0(v)}`).join(' · '), 'Create')) await run(async () => { for (const [k, v] of picks) await call('upsert', 'budgets', {category: k, monthly: v}, 'bud'); }, 'Budgets created');
  },
  'add-goal': () => goalForm(), 'edit-goal': el => goalForm(S.data.goals.find(g => g.id === el.dataset.id)),
  'sync-t212': async () => { const a = S.data.accounts.find(x => x.type === 'investment'); if (!a) return toast('Add an investment account first.', true); const st = await call('secrets-status'); if (!st.trading212) return acts['t212-keys'](); toast('Contacting Trading 212… this can take ~10 seconds'); await run(() => call('sync-t212', a.id), r => `Synced ${r.positions} positions`); },
  'sync-crypto': async () => { toast('Fetching live prices…'); await run(() => call('sync-crypto'), r => `Updated ${r.updated} prices${r.missing.length ? ' · no price for ' + r.missing.join(', ') : ''}`); },
  't212-keys': async () => {
    const st = await call('secrets-status');
    const r = await form('Trading 212 API key', [{type: 'note', text: `In Trading 212: <b>Settings → API (Beta)</b> → create a key with <b>read-only</b> permissions (account data, portfolio, history). Paste both the key and the secret. They are encrypted with Windows and never leave this PC except to talk to Trading 212. ${st.secure ? '' : '<b class="neg">Secure storage unavailable.</b>'}`}, {name: 't212Key', label: 'API key' + (st.trading212 ? ' (saved; leave blank to keep)' : ''), type: 'password'}, {name: 't212Secret', label: 'API secret', type: 'password'}, {name: 't212Demo', label: 'Use the practice (demo) account', type: 'checkbox'}], {t212Demo: st.demo}, {danger: st.trading212 ? 'Remove key' : null});
    if (r === 'danger') await call('secrets-save', {t212Key: null, t212Secret: null}).then(() => toast('Key removed'));
    else if (r && r.t212Key) await call('secrets-save', {t212Key: r.t212Key, t212Secret: r.t212Secret, t212Demo: r.t212Demo || null}).then(() => toast('Key saved securely')).catch(e => toast(e.message, true));
  },
  'set-price': async el => { const sym = el.dataset.symbol, cur = S.data.prices[sym]?.gbp; const r = await form('Price for ' + sym, [{name: 'p', label: 'Price per unit (£)', type: 'number', required: true}], {p: cur || ''}); if (r) await run(() => call('price-set', sym, r.p), 'Price saved'); },
  'add-holding': async el => {
    const accs = accountOptions(a => a.type === el.dataset.type); if (!accs.length) return toast('Add an account of this type first.', true);
    const r = await form('Add a holding by hand', [{name: 'accountId', label: 'Account', type: 'select', options: accs}, {name: 'symbol', label: 'Symbol / ticker', required: true}, {name: 'name', label: 'Name'}, {name: 'quantity', label: 'Quantity', type: 'number', required: true}, {name: 'cost', label: 'Total cost paid (£)', type: 'money'}, {name: 'price', label: 'Current price per unit (£)', type: 'number'}]);
    if (r) await run(async () => { await call('upsert', 'holdings', {accountId: r.accountId, symbol: r.symbol.toUpperCase(), name: r.name || r.symbol, quantity: r.quantity, cost: r.cost, source: 'manual'}, 'hold'); if (r.price) await call('price-set', r.symbol.toUpperCase(), r.price); }, 'Holding added');
  },
  'add-category': () => categoryForm(), 'edit-category': el => categoryForm(catById(el.dataset.id)),
  'add-rule': () => ruleForm(), 'edit-rule': el => ruleForm(S.data.rules.find(r => r.id === el.dataset.id)),
  'save-start': async () => { const v = Math.min(28, Math.max(1, parseInt($('set-start').value) || 1)); await run(() => call('settings', {monthStartDay: v}), 'Saved'); },
  recat: () => run(() => call('recategorise', false), r => `${r.changed} categorised, ${r.linked} transfers linked`),
  'recat-all': async () => { if (await confirmBox('Re-categorise everything?', 'Transactions you categorised by hand are kept.', 'Re-categorise')) await run(() => call('recategorise', true), r => `${r.changed} changed, ${r.linked} transfers linked`); },
  'backup-now': () => run(() => call('backup-now'), 'Backup created'),
  backups: async () => {
    const list = await call('backups-list'); if (!list.length) return toast('No backups yet.', true);
    const r = await form('Restore a backup', [{name: 'name', label: 'Backup', type: 'select', options: list.map(n => [n, n])}, {type: 'note', text: 'Your current data is backed up first.'}], {}, {submit: 'Restore'});
    if (r) await run(() => call('backup-restore', r.name), 'Restored');
  },
  'export-data': async () => { if (await call('data-export')) toast('Exported. Keep this file private: it contains all your finances.'); },
  'import-data': async () => { if (await confirmBox('Restore from an export?', 'This replaces all current data (a backup is made first).', 'Choose file…')) await run(() => call('data-import'), 'Restored'); },
  'export-tx': async () => { if (await call('tx-export-csv')) toast('Exported'); },
  reset: async () => { if (await confirmBox('Reset all data?', 'Everything is removed and the starter accounts are recreated. A backup is made first.', 'Reset')) await run(() => call('reset-data'), 'Reset complete'); },
  print: () => window.print(),
  'rec-cancel': async el => { if (await confirmBox('Mark as cancelled?', 'It stays in the list as cancelled and no longer counts towards your monthly total or upcoming payments. You can restore it any time.', 'Mark cancelled')) await run(() => call('upsert', 'recurring', {kind: 'override', key: el.dataset.key, status: 'cancelled'}, 'rec'), 'Marked as cancelled'); },
  'sum-kind': el => { S.sumKind = el.dataset.kind; render(); },
  'plan-add': () => planForm(null), 'plan-edit': el => planForm(S.data.recurring.find(r => r.id === el.dataset.id)),
  'rec-restore': el => run(() => call('remove', 'recurring', el.dataset.id), 'Restored'),
  'rec-add': () => recForm(null, false), 'rec-add-income': () => recForm(null, true),
  'rec-edit': el => { const m = S.data.recurring.find(r => r.id === el.dataset.id); return recForm(m, !!m.income); }
};

async function planForm(m) {
  const r = await form(m ? 'Edit planned cost' : 'Add a planned cost', [{name: 'name', label: 'What is it?', required: true}, {name: 'amount', label: 'Cost per month (£)', type: 'money', required: true}, {name: 'startDate', label: 'First payment due', type: 'date', required: true}, {name: 'endDate', label: 'Ends (optional)', type: 'date'},
    {name: 'category', label: 'Category', type: 'select', options: categoryOptions(['expense'])}, {type: 'note', text: 'Used on the Summary page to check you will have the money when it starts. It does not change your history.'}],
    m || {name: 'Caravan site fees', amount: 55000, startDate: '2027-09-01', category: 'caravan'}, {danger: m ? 'Delete' : null});
  if (r === 'danger') await run(() => call('remove', 'recurring', m.id));
  else if (r) await run(() => call('upsert', 'recurring', {...(m || {}), ...r, kind: 'planned', status: 'active'}, 'plan'), 'Saved');
}

async function recForm(m, income) {
  const freqs = [['weekly', 'Weekly'], ['fortnightly', 'Every 2 weeks'], ['4-weekly', 'Every 4 weeks'], ['monthly', 'Monthly'], ['quarterly', 'Quarterly'], ['yearly', 'Yearly']];
  const r = await form(m ? 'Edit ' + (income ? 'income' : 'subscription') : income ? 'Add regular income' : 'Add subscription', [
    {name: 'name', label: 'Name', required: true}, {name: 'amount', label: 'Amount (£)', type: 'money', required: true},
    {name: 'frequency', label: 'How often', type: 'select', options: freqs}, {name: 'nextDate', label: 'Next date', type: 'date'},
    ...(income ? [] : [{name: 'category', label: 'Category', type: 'select', options: categoryOptions(['expense'])}]),
    {name: 'status', label: 'Status', type: 'select', options: [['active', 'Active'], ['cancelled', 'Cancelled']]}],
    m || {frequency: 'monthly', category: 'subscriptions', status: 'active', nextDate: S.dash.today}, {danger: m ? 'Delete' : null});
  if (r === 'danger') await run(() => call('remove', 'recurring', m.id));
  else if (r) await run(() => call('upsert', 'recurring', {...(m || {}), ...r, kind: 'manual', income: !!income}, 'rec'), 'Saved');
}

async function goalForm(g) {
  const r = await form(g ? 'Edit goal' : 'New savings goal', [{name: 'name', label: 'Goal', required: true}, {name: 'target', label: 'Target (£)', type: 'money', required: true}, {name: 'accountId', label: 'Track balance of', type: 'select', options: [['', 'Manual (enter saved amount)'], ...accountOptions(a => ['savings', 'pot', 'current'].includes(a.type))]}, {name: 'saved', label: 'Saved so far if manual (£)', type: 'money'}, {name: 'deadline', label: 'Deadline', type: 'date'}], g || {}, {danger: g ? 'Delete' : null});
  if (r === 'danger') await run(() => call('remove', 'goals', g.id)); else if (r) await run(() => call('upsert', 'goals', {...(g || {}), ...r}, 'goal'), 'Saved');
}
async function categoryForm(c) {
  const r = await form(c ? 'Edit category' : 'New category', [{name: 'name', label: 'Name', required: true}, {name: 'kind', label: 'Kind', type: 'select', options: [['expense', 'Spending'], ['income', 'Income'], ['saving', 'Saving / investing'], ['transfer', 'Transfer (ignored)']]}, {name: 'color', label: 'Colour', type: 'color'}], c || {color: '#939cae', kind: 'expense'});
  if (r) await run(() => call('upsert', 'categories', {...(c || {}), ...r}, 'cat'), 'Saved');
}
async function ruleForm(rule) {
  const r = await form(rule ? 'Edit rule' : 'New rule', [{name: 'pattern', label: 'Text to match in the description', required: true, hint: 'Plain text or a regular expression, e.g. <code>tesco|asda</code>. Not case sensitive.'}, {name: 'category', label: 'Category', type: 'select', options: categoryOptions()}], rule || {}, {danger: rule ? 'Delete' : null});
  if (r === 'danger') await run(() => call('remove', 'rules', rule.id));
  else if (r) await run(async () => { await call('upsert', 'rules', {...(rule || {}), ...r}, 'rule'); await call('recategorise', false); }, 'Rule saved and applied');
}

// ---------- events
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (el && acts[el.dataset.act]) { e.preventDefault(); Promise.resolve(acts[el.dataset.act](el)).catch(err => toast(String(err.message || err), true)); }
});
document.addEventListener('input', e => { if (e.target.id === 'tx-q') { S.tx.q = e.target.value; clearTimeout(S.qTimer); S.qTimer = setTimeout(() => { const pos = e.target.selectionStart; render(); const q = $('tx-q'); q.focus(); q.setSelectionRange(pos, pos); }, 200); } });
document.addEventListener('change', async e => {
  const el = e.target, k = el.dataset.change;
  if (!k) return;
  const t = S.tx;
  if (k === 'tx-scope') { t.scope = el.value; t.limit = 200; render(); }
  else if (k === 'tx-account') { t.account = el.value; t.limit = 200; render(); }
  else if (k === 'tx-category') { t.category = el.value; t.limit = 200; render(); }
  else if (k === 'tx-kind') { t.kind = el.value; t.limit = 200; render(); }
  else if (k === 'tx-sel') { el.checked ? t.selected.add(el.dataset.id) : t.selected.delete(el.dataset.id); render(); }
  else if (k === 'tx-all') { filteredTx().slice(0, t.limit).forEach(x => el.checked ? t.selected.add(x.id) : t.selected.delete(x.id)); render(); }
  else if (k === 'tx-cat') {
    const tx = S.data.transactions.find(x => x.id === el.dataset.id), name = tx.merchant || tx.description;
    const similar = S.data.transactions.filter(x => x.id !== tx.id && (x.merchant || x.description) === name && !x.manualCategory && x.kind !== 'transfer').length;
    let remember = false;
    if (similar) remember = await confirmBox('Apply to similar?', `Always categorise “${esc(name.slice(0, 40))}” as <b>${esc(catName(el.value))}</b>? This also updates ${similar} other transaction${similar === 1 ? '' : 's'}.`, 'Yes, remember');
    await run(() => call('tx-category', [el.dataset.id], el.value, remember), 'Category updated');
  }
});
document.addEventListener('mousemove', e => {
  const tip = $('tip'), el = e.target.closest?.('[data-tip]');
  if (!el) { tip.style.display = 'none'; return; }
  tip.textContent = el.dataset.tip; tip.style.display = 'block';
  tip.style.left = Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8) + 'px'; tip.style.top = (e.clientY + 14) + 'px';
});
for (const [id, m] of [['win-min', 'win-min'], ['win-max', 'win-max'], ['win-close', 'win-close']]) $(id).onclick = () => call(m);

// ---------- updates (same flow as Overlay Studio)
function renderUpdate(u) {
  const text = {idle: 'Check for a new release.', checking: 'Checking GitHub for updates...', current: 'Up to date.', available: 'Version ' + u.version + ' is available.',
    downloading: (u.downloadMode === 'full' ? 'Downloading full update' : u.downloadMode === 'changes' ? 'Downloading changed data' : 'Preparing update') + ': ' + (u.percent || 0) + '%' + (u.total ? ' · ' + (u.transferred / 1048576).toFixed(1) + ' / ' + (u.total / 1048576).toFixed(1) + ' MB' : ''),
    downloaded: 'Version ' + u.version + ' is ready. Your data is kept.', installing: 'Installing update...', error: u.message, disabled: u.message};
  $('update-status').textContent = 'v' + u.currentVersion + ' | ' + text[u.status];
  $('update-check').hidden = !(u.status === 'error' && u.version);
  $('update-check').textContent = 'Retry update';
  $('update-download').hidden = u.status !== 'available';
  $('update-install').hidden = u.status !== 'downloaded';
}
$('update-check').onclick = async () => renderUpdate(await call('update-check'));
$('update-download').onclick = async () => renderUpdate(await call('update-download'));
$('update-install').onclick = async () => { await call('update-install'); };
window.sft.on(m => {
  if (m.type === 'update') renderUpdate(m);
  if (m.type === 'prices' && !S.busy && !document.querySelector('dialog[open]') && !['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) reload().then(() => { if (m.message) toast(m.message); });
});
call('update-state').then(renderUpdate).catch(() => {});

reload().catch(e => { $('content').innerHTML = `<div class="empty"><b>Could not load your data</b>${esc(e.message)}</div>`; });
