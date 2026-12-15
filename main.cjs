const {app, BrowserWindow, ipcMain, dialog, shell, Notification, safeStorage, Menu} = require('electron');
const {autoUpdater} = require('electron-updater');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {Store} = require('./src/store.cjs');
const analytics = require('./src/analytics.cjs');
const service = require('./src/service.cjs');
const sync = require('./src/sync.cjs');
const importers = require('./src/importers.cjs');
const pdf = require('./src/pdf.cjs');
const {createUpdates} = require('./src/updates.cjs');

const testDir = process.env.SFT_DATA_DIR;
if (testDir) app.setPath('userData', testDir);
if (!testDir && !app.requestSingleInstanceLock()) app.quit();

let win, store, updates, updateTimer, refreshTimer;
const send = message => { if (win && !win.isDestroyed()) win.webContents.send('sft:event', message); };
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

// ---- API keys live outside the data file, encrypted with the OS keychain (Windows DPAPI).
const secretsFile = () => path.join(app.getPath('userData'), 'secrets.bin');
function readSecrets() {
  try { return JSON.parse(safeStorage.decryptString(fs.readFileSync(secretsFile()))); } catch { return {}; }
}
function writeSecrets(value) {
  if (!safeStorage.isEncryptionAvailable()) throw Error('Secure storage is not available on this PC, so keys cannot be saved.');
  fs.writeFileSync(secretsFile(), safeStorage.encryptString(JSON.stringify(value)));
}

// ---- live prices: crypto from Crypto.com's public data, stocks from Trading 212 when a read-only key is saved.
function recordSnapshot() {
  const bal = analytics.balances(store.data), byType = {};
  for (const a of store.data.accounts) if (!a.archived) byType[a.type] = (byType[a.type] || 0) + (['investment', 'crypto'].includes(a.type) ? bal[a.id].invested : bal[a.id].total);
  const nw = analytics.netWorth(store.data), date = analytics.todayISO();
  const entry = {date, at: new Date().toISOString(), assets: nw.assets, liabilities: nw.liabilities, net: nw.net, byType};
  const snaps = store.data.snapshots, last = snaps[snaps.length - 1];
  if (last && last.date === date) snaps[snaps.length - 1] = entry; else snaps.push(entry);
  if (snaps.length > 1500) snaps.splice(0, snaps.length - 1500);
  store.save();
}
let refreshing = false;
async function refreshMarkets(manual) {
  if (refreshing || !store) return {};
  refreshing = true;
  const out = {crypto: null, stocks: null};
  try {
    const cryptoSymbols = analytics.holdings(store.data).filter(h => store.data.accounts.find(a => a.id === h.accountId)?.type === 'crypto').map(h => h.symbol);
    if (cryptoSymbols.length) {
      try { const r = await sync.cryptoPrices(cryptoSymbols); service.applyPrices(store, r.prices, r.changes); out.crypto = Object.keys(r.prices).length; }
      catch (e) { out.cryptoError = e.message; }
    }
    const s = readSecrets(), t212 = store.data.accounts.find(a => a.type === 'investment');
    if (s.t212Key && t212) {
      try { const r = await sync.trading212({key: s.t212Key, secret: s.t212Secret, demo: !!s.t212Demo}); out.stocks = service.applyT212(store, t212.id, r, r.cash); }
      catch (e) { out.stocksError = e.message; }
    }
    recordSnapshot();
    send({type: 'prices', message: manual ? '' : ''});
  } finally { refreshing = false; }
  return out;
}

const csvEscape = v => /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);

async function loadFile(file) {
  if (file.pdf) { const parsed = await pdf.parsePDF(Buffer.from(file.pdf, 'base64')); return {parsed, key: parsed.key}; }
  return {parsed: importers.parseFile(file.text), key: importers.fileKey(file.text)};
}

const handlers = {
  data: () => store.data,
  dashboard: period => analytics.dashboard(store.data, period || analytics.periodOf(analytics.todayISO(), store.data.settings.monthStartDay)),
  'account-save': input => store.upsertAccount(input),
  'account-delete': id => store.deleteAccount(id),
  'account-balance': (id, pence) => store.setCurrentBalance(id, pence),
  'tx-add': input => { const tx = store.addTransaction(input); analytics.applyCategories(store.data); analytics.detectTransfers(store.data); store.save(); return tx; },
  'tx-update': (id, patch) => store.updateTransaction(id, patch),
  'tx-delete': ids => store.deleteTransactions(ids),
  'cat-tx': (period, category) => analytics.categoryTransactions(store.data, period, category),
  'tx-category': (ids, category, remember) => service.setCategory(store, ids, category, {remember}),
  'tx-unlink': transferId => { analytics.unlinkTransfer(store.data, transferId); store.save(); },
  recategorise: all => service.recategorise(store, {all}),
  upsert: (collection, item, prefix) => {
    if (!['categories', 'rules', 'budgets', 'goals', 'recurring', 'holdings'].includes(collection)) throw Error('Unknown collection.');
    return store.upsert(collection, item, prefix || collection.slice(0, 4));
  },
  remove: (collection, id) => {
    if (!['categories', 'rules', 'budgets', 'goals', 'recurring', 'holdings', 'trades'].includes(collection)) throw Error('Unknown collection.');
    store.remove(collection, id);
  },
  settings: patch => store.setSettings(patch),
  'import-pick': async () => {
    const r = await dialog.showOpenDialog(win, {title: 'Choose statements and exports (CSV or PDF)', properties: ['openFile', 'multiSelections'], filters: [{name: 'Statements', extensions: ['csv', 'txt', 'pdf']}]});
    if (r.canceled) return [];
    return r.filePaths.map(p => {
      const stat = fs.statSync(p);
      if (stat.size > 50 * 1024 * 1024) throw Error(path.basename(p) + ' is too large.');
      const isPdf = /\.pdf$/i.test(p);
      return isPdf ? {name: path.basename(p), pdf: fs.readFileSync(p).toString('base64')} : {name: path.basename(p), text: fs.readFileSync(p, 'utf8')};
    });
  },
  'import-preview': async file => { const {parsed, key} = await loadFile(file); return service.previewParsed(store, parsed, key, file.name); },
  'import-run': async (accountId, file) => { const {parsed, key} = await loadFile(file); return service.importParsed(store, accountId, parsed, key, file.name); },
  'backups-list': () => store.listBackups(),
  'backup-now': () => { store.backup(); return store.listBackups(); },
  'backup-restore': name => { store.backup(); store.restore(name); },
  'data-export': async () => {
    const r = await dialog.showSaveDialog(win, {title: 'Export all data', defaultPath: 'sprite-finance-backup.sft.json', filters: [{name: 'Finance data', extensions: ['json']}]});
    if (r.canceled) return false;
    fs.writeFileSync(r.filePath, store.export());
    return true;
  },
  'data-import': async () => {
    const r = await dialog.showOpenDialog(win, {title: 'Restore from an exported file', properties: ['openFile'], filters: [{name: 'Finance data', extensions: ['json']}]});
    if (r.canceled) return false;
    store.backup();
    store.replaceAll(fs.readFileSync(r.filePaths[0], 'utf8'));
    return true;
  },
  'tx-export-csv': async () => {
    const r = await dialog.showSaveDialog(win, {title: 'Export transactions', defaultPath: 'transactions.csv', filters: [{name: 'CSV', extensions: ['csv']}]});
    if (r.canceled) return false;
    const accounts = new Map(store.data.accounts.map(a => [a.id, a.name]));
    const rows = [['Date', 'Account', 'Description', 'Merchant', 'Category', 'Amount', 'Notes'], ...[...store.data.transactions].sort((a, b) => a.date.localeCompare(b.date)).map(t => [t.date, accounts.get(t.accountId) || '', t.description, t.merchant, t.category, (t.amount / 100).toFixed(2), t.notes])];
    fs.writeFileSync(r.filePath, rows.map(r => r.map(csvEscape).join(',')).join('\r\n'));
    return true;
  },
  'reset-data': () => { store.backup(); store.replaceAll({}); store.data.accounts = []; require('./src/store.cjs').seedAccounts(store.data); store.save(); },
  'secrets-status': () => { const s = readSecrets(); return {trading212: !!s.t212Key, demo: !!s.t212Demo, secure: safeStorage.isEncryptionAvailable()}; },
  'secrets-save': patch => { const s = {...readSecrets(), ...patch}; for (const k of Object.keys(s)) if (s[k] === '' || s[k] === null) delete s[k]; writeSecrets(s); },
  'sync-t212': async accountId => {
    const s = readSecrets();
    const result = await sync.trading212({key: s.t212Key, secret: s.t212Secret, demo: !!s.t212Demo});
    const n = service.applyT212(store, accountId, result, result.cash);
    recordSnapshot();
    return {positions: n, cash: result.cash};
  },
  'sync-crypto': async () => {
    const symbols = analytics.holdings(store.data).filter(h => store.data.accounts.find(a => a.id === h.accountId)?.type === 'crypto').map(h => h.symbol);
    if (!symbols.length) throw Error('No crypto holdings yet. Import a Crypto.com export first.');
    const r = await sync.cryptoPrices(symbols);
    service.applyPrices(store, r.prices, r.changes);
    recordSnapshot();
    return {updated: Object.keys(r.prices).length, missing: r.missing};
  },
  'price-set': (symbol, gbp) => { store.data.prices[symbol] = {gbp: Number(gbp), at: new Date().toISOString(), source: 'manual'}; store.save(); },
  'refresh-now': () => refreshMarkets(true),
  snapshot: () => { const nw = analytics.netWorth(store.data); store.data.snapshots.push({date: analytics.todayISO(), ...nw}); store.save(); },
  'open-external': url => { if (/^https:\/\/(github\.com|docs\.trading212\.com|www\.monzo\.com)\//.test(url)) shell.openExternal(url); },
  'update-state': () => updates.state(),
  'update-check': () => updates.check(),
  'update-download': () => updates.download(),
  'update-install': () => { updates.install(); },
  'win-min': () => win.minimize(),
  'win-max': () => win.isMaximized() ? win.unmaximize() : win.maximize(),
  'win-close': () => win.close(),
  version: () => app.getVersion()
};

ipcMain.handle('sft', async (event, method, ...args) => {
  if (event.senderFrame !== event.sender.mainFrame) throw Error('Not allowed.');
  const handler = handlers[method];
  if (!handler) throw Error('Unknown method: ' + method);
  const result = await handler(...args);
  return result === undefined ? null : result;
});

function createWindow() {
  win = new BrowserWindow({
    width: 1480, height: 940, minWidth: 1000, minHeight: 640, frame: false, backgroundColor: '#101113', title: 'Sprite Finance Tracker',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: {nodeIntegration: false, contextIsolation: true, sandbox: true, preload: path.join(__dirname, 'preload.cjs')}
  });
  win.setMenuBarVisibility(false);
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
  win.webContents.session.setPermissionRequestHandler((_c, _p, cb) => cb(false));
  win.loadURL(pathToFileURL(path.join(__dirname, 'ui', 'index.html')).href);
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  store = new Store(path.join(app.getPath('userData'), 'data'));
  store.backup();
  createWindow();
  const enabled = app.isPackaged && !testDir && !process.env.PORTABLE_EXECUTABLE_FILE && fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'));
  updates = createUpdates({
    updater: autoUpdater, version: app.getVersion(), enabled,
    disabledReason: 'Automatic updates need the installed GitHub release. Development copies are updated manually.', send,
    notify: version => {
      if (!Notification.isSupported()) return;
      const n = new Notification({title: 'Sprite Finance Tracker update', body: 'Version ' + version + ' is ready. Open the app to download it.'});
      n.on('click', () => { win.restore(); win.show(); win.focus(); });
      n.show();
    }
  });
  refreshMarkets(false);
  refreshTimer = setInterval(() => refreshMarkets(false), 10 * 60 * 1000);
  refreshTimer.unref();
  updates.check();
  updateTimer = setInterval(() => updates.check(), 60 * 60 * 1000);
  updateTimer.unref();
});
app.on('window-all-closed', () => { clearInterval(updateTimer); clearInterval(refreshTimer); app.quit(); });
