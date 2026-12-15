const {_electron: electron} = require(process.env.PLAYWRIGHT_PATH);
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sft-pkg-'));
  const app = await electron.launch({executablePath: path.resolve('dist/win-unpacked/Sprite Finance Tracker.exe'), env: {...process.env, SFT_DATA_DIR: dir}});
  const win = await app.firstWindow();
  await win.waitForSelector('.welcome');
  console.log('packaged app OK:', (await win.textContent('#update-status')));
  await app.close();
})().catch(e => { console.error(e.message); process.exit(1); });
