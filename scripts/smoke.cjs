// Launches the real app against sample data and screenshots every view. Usage: node scripts/smoke.cjs <outDir>
const path = require('node:path'), fs = require('node:fs'), os = require('node:os');
const {_electron: electron} = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const {build} = require('./sample-data.cjs');
(async () => {
  const out = path.resolve(process.argv[2] || 'smoke-out'); fs.mkdirSync(out, {recursive: true});
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sft-smoke-'));
  build(path.join(dir, 'data'));
  const app = await electron.launch({args: ['.'], cwd: path.join(__dirname, '..'), env: {...process.env, SFT_DATA_DIR: dir}});
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', e => errors.push('pageerror: ' + e.message));
  win.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await win.setViewportSize({width: 1480, height: 900}).catch(() => {});
  await win.waitForSelector('.kpi');
  for (const v of ['overview', 'summary', 'accounts', 'transactions', 'budgets', 'savings', 'loan', 'investments', 'crypto', 'recurring', 'reports', 'settings']) {
    await win.click(`#menu button[data-view="${v}"]`);
    await win.waitForTimeout(250);
    await win.screenshot({path: path.join(out, v + '.png')});
    const txt = await win.textContent('#content');
    if (/undefined|NaN|\[object/.test(txt)) errors.push(`${v}: suspicious text ${txt.match(/.{30}(undefined|NaN|\[object).{30}/)?.[0]}`);
  }
  // drill into a budget row and move a transaction to another category
  await win.click('#menu button[data-view="budgets"]');
  const row = win.locator('tr.drill').first();
  if (await row.count()) {
    await row.click(); await win.waitForSelector('dialog select[data-drill]');
    await win.screenshot({path: path.join(out, 'drill.png')});
    const n = await win.locator('dialog select[data-drill]').count();
    await win.locator('dialog select[data-drill]').first().selectOption('shopping');
    await win.waitForTimeout(500);
    const n2 = await win.locator('dialog select[data-drill]').count();
    if (n2 >= n) errors.push(`drill: expected fewer than ${n} rows after recategorising, got ${n2}`);
    await win.click('dialog button.primary'); await win.waitForTimeout(200);
  }
  // interactive checks: add a transaction through the dialog, then recategorise one
  await win.click('#menu button[data-view="transactions"]');
  const before = await win.locator('#content tbody tr, #content table tr').count();
  await win.click('button[data-act="add-tx"]');
  await win.fill('dialog input[name=description]', 'SMOKE TEST COFFEE');
  await win.fill('dialog input[name=abs]', '3.20');
  await win.click('dialog button.primary');
  await win.waitForTimeout(400);
  const after = await win.locator('#content table tr').count();
  if (after !== before + 1) errors.push(`add transaction: rows ${before} -> ${after}`);
  await win.selectOption('#content select.cat >> nth=0', 'gifts');
  await win.waitForTimeout(300);
  if (await win.locator('dialog[open]').count()) { await win.screenshot({path: path.join(out, 'confirm.png')}); await win.click('dialog button[data-x=cancel]'); }
  await win.waitForTimeout(400);
  if (!(await win.textContent('#content')).includes('SMOKE TEST COFFEE')) errors.push('new transaction not shown');
  await win.click('#menu button[data-view="accounts"]'); await win.click('button[data-act="set-balance"] >> nth=0'); await win.screenshot({path: path.join(out, 'dialog.png')});
  console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'No page errors');
  await app.close();
  process.exit(errors.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
