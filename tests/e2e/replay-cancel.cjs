// End-to-end check for replay progress + cancelling the remaining tabs.
const { chromium } = require('playwright');
const fs = require('fs'); const http = require('http'); const os = require('os'); const path = require('path');
const resultsDir = path.resolve(__dirname, '../../test-results');
fs.mkdirSync(resultsDir, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
function check(name, cond, detail) { console.log(cond ? 'PASS' : 'FAIL', name, cond ? '' : JSON.stringify(detail)); if (!cond) failures++; }
async function waitUntil(fn, timeout=6000, interval=80) { const start=Date.now(); let last; while (Date.now()-start<timeout) { try { last=await fn(); if (last) return last; } catch(e){ last='ERR:'+e.message; } await sleep(interval); } return last; }
async function main() {
  const server = http.createServer((req,res) => {
    const path = req.url.split('?')[0];
    res.writeHead(200, {'content-type':'text/html; charset=utf-8'});
    res.end('<!doctype html><html><head><title>Read ' + path.slice(1) + '</title></head><body>' + path + '</body></html>');
  });
  await new Promise(r => server.listen(0,'127.0.0.1',r)); const base = 'http://127.0.0.1:' + server.address().port;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'iwr-cancel-'));
  const ext = path.resolve(__dirname, '../../dist');
  const launchOptions = {
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-crash-reporter', '--disable-extensions-except=' + ext, '--load-extension=' + ext],
    viewport: { width: 420, height: 820 }
  };
  if (process.env.CHROME_PATH) launchOptions.executablePath = process.env.CHROME_PATH;
  else launchOptions.channel = process.env.IWR_CHANNEL || 'chromium';
  const context = await chromium.launchPersistentContext(profile, launchOptions);
  let workers=context.serviceWorkers(); if(!workers.length) workers=[await context.waitForEvent('serviceworker',{timeout:15000})];
  const panel=context.pages()[0]; const errs=[]; panel.on('pageerror', e=>errs.push(e.message));
  await panel.goto('chrome-extension://' + new URL(workers[0].url()).host + '/sidepanel.html'); await panel.bringToFront(); await sleep(400);
  const winId = await panel.evaluate(async()=> (await chrome.windows.getCurrent()).id);
  const N = 24;
  for (let i=0;i<N;i++) await panel.evaluate(async({url,winId})=>{ await chrome.tabs.create({url,windowId:winId,active:false}); },{url: base + '/r' + i, winId});
  await waitUntil(async () => (await panel.evaluate(async()=> (await chrome.tabs.query({})).filter(t=>t.url && t.url.startsWith('http://127.0.0.1') && t.status === 'complete').length)) >= N, 8000, 150);
  await sleep(400);
  await panel.bringToFront();
  // Slow down tab creation so we can observe progress and cancel reliably.
  await panel.evaluate(() => {
    const original = chrome.tabs.create.bind(chrome.tabs);
    chrome.tabs.create = async (props) => { await new Promise(r => setTimeout(r, 110)); return original(props); };
  });
  const res = await panel.evaluate(async ({winId}) => await chrome.runtime.sendMessage({type:'collect', scope:'all', windowId:winId}), {winId});
  check('setup: collected 24 tabs', res && res.added === N && res.closed === N, res);
  await waitUntil(async () => (await panel.locator('.item').count()) === N, 6000);
  await panel.waitForTimeout(300);
  const tabsBefore = (await panel.evaluate(async()=> (await chrome.tabs.query({})).length));
  await panel.locator('.replay-btn').click();
  await panel.locator('.sheet-panel').waitFor({state:'visible'});
  check('replay sheet shows 24 to open', (await panel.locator('.stat-num').first().innerText()) === String(N), await panel.locator('.stat-num').allInnerTexts());
  await panel.locator('[data-action="replay-confirm"]').click();
  const progressSeen = await waitUntil(async () => (await panel.locator('.replay-progress').count()) > 0, 2000, 30);
  check('progress view appears', progressSeen === true, progressSeen);
  await panel.waitForTimeout(300);
  const progressText = await panel.locator('.sheet-body').innerText();
  check('progress shows count and percent', /已处理/.test(await panel.locator('.sheet-head').innerText()) && /%/.test(await panel.locator('.progress-percent').innerText()) && (await panel.locator('.progress-count').count()) === 1, progressText);
  const beforeCancelDone = await panel.locator('.progress-count').innerText();
  await panel.locator('.sheet-foot .btn-ghost').click();
  await waitUntil(async () => (await panel.locator('.sheet-panel').count()) === 0, 6000);
  const toast = (await panel.locator('.toast').innerText().catch(()=>'')).replace(/\n/g,' ');
  check('cancel closes sheet and reports cancelled remainder', toast.includes('已打开') && toast.includes('已取消剩余'), toast);
  const m = toast.match(/已打开 (\d+) 个页签/);
  const opened = m ? Number(m[1]) : -1;
  check('cancel stopped early (less than 24 opened)', opened > 0 && opened < N, { opened, toast, beforeCancelDone });
  await sleep(400);
  const tabsAfter = await panel.evaluate(async()=> (await chrome.tabs.query({})).map(t => t.url));
  const newHttpTabs = tabsAfter.filter(u => u && u.startsWith(base + '/r')).length;
  const panelRemains = tabsAfter.filter(u => u && u.endsWith('/sidepanel.html')).length;
  const blankTabs = tabsAfter.filter(u => u && u.startsWith('chrome://newtab')).length;
  check('tab count consistent with opened count (only the active panel tab remained after collect-all)', newHttpTabs === opened && panelRemains === 1 && blankTabs === 0, { opened, tabsAfter });
  check('no page errors', errs.length === 0, errs);
  await panel.screenshot({ path: path.join(resultsDir, 'replay-cancel.png') });
  console.log('FAILURES', failures);
  await context.close(); server.close();
  process.exit(failures ? 1 : 0);
}
main().catch(e=>{ console.error('FATAL', e); process.exit(2); });

