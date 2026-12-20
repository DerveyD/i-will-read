// End-to-end checks for item delete, multi-select batch actions, keep-current-page and collect-all focus rules.
const { chromium } = require('playwright');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const favicon = fs.readFileSync(path.resolve(__dirname, '../../public/icon/32.png'));
const resultsDir = path.resolve(__dirname, '../../test-results');
fs.mkdirSync(resultsDir, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
function check(name, cond, detail) {
  if (cond) console.log('PASS', name);
  else { failures++; console.log('FAIL', name, detail === undefined ? '' : JSON.stringify(detail)); }
}
async function waitUntil(fn, timeout = 6000, interval = 100) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try { last = await fn(); if (last) return last; } catch (error) { last = 'ERR:' + error.message; }
    await sleep(interval);
  }
  return last;
}

const titles = {
  '/a': 'Alpha 手册', '/b': 'Beta 设计', '/c': 'Gamma 笔记', '/d': 'Delta 待读', '/e': 'Epsilon 摘录', '/f': 'Zeta 灵感',
  '/p1': 'Pinned 一', '/p2': 'Pinned 二', '/active-page': 'Current Focus Page', '/collect-me': 'Collect Me Page',
  '/solo-1': 'Solo One', '/solo-2': 'Solo Two', '/extra': 'Extra Page', '/extra2': 'Extra Page Two',
  '/cmd-a': 'Command Alpha', '/cmd-b': 'Command Beta', '/header-current': 'Header Current', '/header-other': 'Header Other',
  '/dom-a': 'Domain A Page', '/dom-b': 'Domain B Page', '/dom-c': 'Domain C Page'
};

async function main() {
  const heldSlowFav = [];
  let releaseSlowFav = () => {};
  const server = http.createServer((req, res) => {
    const pathname = req.url.split('#')[0].split('?')[0];
    if (pathname === '/fav.png') { res.writeHead(200, { 'content-type': 'image/png' }); res.end(favicon); return; }
    if (pathname === '/slow-fav.png') { heldSlowFav.push(res); return; }
    if (pathname === '/favicon.ico') { res.writeHead(404); res.end(); return; }
    if (pathname === '/no-icon') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><head><meta charset="utf-8"><title>No Icon Page</title></head><body><h1>No Icon Page</h1></body></html>');
      return;
    }
    if (pathname === '/slow-icon') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><head><meta charset="utf-8"><title>Slow Icon Page</title><link rel="icon" type="image/png" href="/slow-fav.png"></head><body><h1>Slow Icon Page</h1></body></html>');
      return;
    }
    const title = titles[pathname] || 'Test Page';
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html><head><meta charset="utf-8"><title>' + title + '</title><link rel="icon" type="image/png" href="/fav.png"></head><body><h1>' + title + '</h1></body></html>');
  });
  await new Promise((resolve) => server.listen(0, '0.0.0.0', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const altBase = 'http://127.0.0.2:' + server.address().port;
  releaseSlowFav = () => {
    while (heldSlowFav.length) {
      const res = heldSlowFav.shift();
      try {
        res.writeHead(200, { 'content-type': 'image/png' });
        res.end(favicon);
      } catch (error) {}
    }
  };

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'iwr-features-'));
  const ext = path.resolve(__dirname, '../../dist');
  const launchOptions = {
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-crash-reporter', '--disable-extensions-except=' + ext, '--load-extension=' + ext],
    viewport: { width: 420, height: 840 }
  };
  if (process.env.CHROME_PATH) launchOptions.executablePath = process.env.CHROME_PATH;
  else launchOptions.channel = process.env.IWR_CHANNEL || 'chromium';
  const context = await chromium.launchPersistentContext(profile, launchOptions);
  let workers = context.serviceWorkers();
  if (!workers.length) workers = [await context.waitForEvent('serviceworker', { timeout: 15000 })];
  const sw = workers[0];
  const extId = new URL(sw.url()).host;
  const panel = context.pages()[0] || await context.newPage();
  const pageErrors = [];
  panel.on('pageerror', (error) => pageErrors.push('pageerror: ' + error.message));
  panel.on('console', (message) => { if (message.type() === 'error') pageErrors.push('console: ' + message.text().slice(0, 300)); });
  await panel.goto('chrome-extension://' + extId + '/sidepanel.html');
  await panel.bringToFront();
  await sleep(600);

  const settingsNow = async () => panel.evaluate(async () => (await chrome.storage.local.get('settings')).settings || null);
  const tabs = async (windowId) => panel.evaluate(async (windowId) => {
    const query = typeof windowId === 'number' ? { windowId } : {};
    return (await chrome.tabs.query(query)).sort((a, b) => a.index - b.index).map((t) => ({
      id: t.id, windowId: t.windowId, url: t.url, title: t.title, index: t.index, pinned: !!t.pinned, active: !!t.active, favIconUrl: t.favIconUrl || ''
    }));
  }, windowId);
  const readDb = async () => panel.evaluate(async () => {
    const db = await new Promise((resolve, reject) => { const request = indexedDB.open('i-will-read'); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    const items = await new Promise((resolve, reject) => { const request = db.transaction('items', 'readonly').objectStore('items').index('by-sort').getAll(); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    return items.map((i) => ({ id: i.id, title: i.title, url: i.url, note: i.note, tags: i.tags, iconId: i.iconId }));
  });
  const iconCount = async () => panel.evaluate(async () => {
    const db = await new Promise((resolve, reject) => { const request = indexedDB.open('i-will-read'); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    return await new Promise((resolve, reject) => { const request = db.transaction('icons', 'readonly').objectStore('icons').count(); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
  });
  const iconDigestForItem = async (itemId) => panel.evaluate(async (itemId) => {
    const db = await new Promise((resolve, reject) => { const request = indexedDB.open('i-will-read'); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    const getFrom = (store, key) => new Promise((resolve, reject) => { const request = db.transaction(store, 'readonly').objectStore(store).get(key); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    const item = await getFrom('items', itemId);
    if (!item || !item.iconId) return null;
    const icon = await getFrom('icons', item.iconId);
    if (!icon) return null;
    const buf = await icon.blob.arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', buf);
    return { iconId: item.iconId, size: buf.byteLength, hash: [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('') };
  }, itemId);
  const orderTitles = async () => panel.locator('.item .item-title').allInnerTexts();
  const toastText = async () => (await panel.locator('.toast').innerText().catch(() => '')).replace(/\n/g, ' ');
  const createWindow = async (url) => panel.evaluate(async (url) => { const win = await chrome.windows.create({ url, focused: true }); return { windowId: win.id, tabId: win.tabs[0].id }; }, url);
  const createTab = async (windowId, url, options = {}) => panel.evaluate(async ({ windowId, url, options }) => (await chrome.tabs.create({ windowId, url, active: false, ...options })).id, { windowId, url, options });
  const waitForHttpTabs = async (windowId, count) => waitUntil(async () => {
    const list = (await tabs(windowId)).filter((t) => t.url && (t.url.startsWith(base) || t.url.startsWith(altBase)));
    return list.length === count && list.every((t) => t.title && t.title !== 'Test Page' && !t.title.startsWith('http')) ? list : null;
  }, 8000, 150);

  // ---- 0. Settings default: keep current page when collecting all ----
  console.log('--- settings default');
  await panel.locator('button[aria-label="设置"]').click();
  await panel.locator('.sheet-panel').waitFor({ state: 'visible' });
  const activeSwitch = panel.locator('button[role="switch"][aria-label="收纳全部时保留当前页面"]');
  check('settings: keep-current-page switch exists and defaults on', (await activeSwitch.count()) === 1 && (await activeSwitch.getAttribute('aria-checked')) === 'true', { count: await activeSwitch.count(), aria: await activeSwitch.getAttribute('aria-checked').catch(() => null) });
  await activeSwitch.click();
  await waitUntil(async () => (await settingsNow())?.skipActiveTabForAll === false, 2000);
  await waitUntil(async () => (await activeSwitch.getAttribute('aria-checked')) === 'false', 2000);
  check('settings: keep-current-page can be turned off', (await settingsNow())?.skipActiveTabForAll === false && (await activeSwitch.getAttribute('aria-checked')) === 'false', await settingsNow());
  await panel.locator('.sheet-foot .btn-primary').click();
  await panel.locator('.sheet-panel').waitFor({ state: 'detached' });

  // ---- seed 6 items via collect-all in a separate window (no remaining tab -> new tab created) ----
  console.log('--- seed library');
  const seedWin = await createWindow(base + '/a');
  const seedIds = { a: seedWin.tabId };
  for (const key of ['b', 'c', 'd', 'e', 'f']) seedIds[key] = await createTab(seedWin.windowId, base + '/' + key);
  const seedTabs = await waitForHttpTabs(seedWin.windowId, 6);
  check('seed: six tabs ready in order', Array.isArray(seedTabs) && seedTabs.map((t) => t.url).join('|') === ['a','b','c','d','e','f'].map((k) => base + '/' + k).join('|'), seedTabs && seedTabs.map((t) => t.url));
  const seedRes = await panel.evaluate(async (windowId) => await chrome.runtime.sendMessage({ type: 'collect', scope: 'all', windowId }), seedWin.windowId);
  check('collect-all: no tabs left -> creates one new tab', seedRes && seedRes.ok && seedRes.added === 6 && seedRes.closed === 6 && seedRes.openedNewTab === true && seedRes.closedTabs.length === 6, seedRes);
  await waitUntil(async () => (await panel.locator('.item').count()) === 6, 5000);
  const seedAfterTabs = await tabs(seedWin.windowId);
  check('collect-all: window left with one active new tab', seedAfterTabs.length === 1 && seedAfterTabs[0].url.startsWith('chrome://newtab') && seedAfterTabs[0].active === true, seedAfterTabs);
  await sleep(600);
  check('seed: library ordered a..f', JSON.stringify(await orderTitles()) === JSON.stringify(['Alpha 手册','Beta 设计','Gamma 笔记','Delta 待读','Epsilon 摘录','Zeta 灵感']), await orderTitles());
  await panel.evaluate(async (windowId) => { try { await chrome.windows.remove(windowId); } catch (error) {} }, seedWin.windowId);
  await panel.bringToFront();
  await sleep(250);

  // ---- 1. Per-item delete button with two-step confirmation ----
  console.log('--- item delete');
  check('row delete: every item has a delete button', (await panel.locator('.tool-delete').count()) === 6 && (await panel.locator('.tool-delete').first().getAttribute('aria-label')).startsWith('删除收藏：'), await panel.locator('.tool-delete').count());
  const betaRow = panel.locator('.item', { hasText: 'Beta 设计' });
  const betaDelete = betaRow.locator('.tool-delete');
  await betaDelete.click();
  await panel.waitForTimeout(150);
  check('row delete: first click asks for confirmation, does not delete', (await betaDelete.getAttribute('aria-label')).startsWith('再点一次确认删除：') && (await betaDelete.getAttribute('class')).includes('is-confirm') && (await panel.locator('.item').count()) === 6 && (await readDb()).length === 6, { label: await betaDelete.getAttribute('aria-label'), count: await panel.locator('.item').count() });
  await panel.waitForTimeout(3400);
  check('row delete: confirmation expires after ~3.2s', (await betaDelete.getAttribute('aria-label')).startsWith('删除收藏：') && !(await betaDelete.getAttribute('class')).includes('is-confirm') && (await panel.locator('.item').count()) === 6, await betaDelete.getAttribute('aria-label'));
  await betaDelete.click();
  await panel.waitForTimeout(120);
  await betaDelete.click();
  await waitUntil(async () => (await panel.locator('.item').count()) === 5, 3000);
  await waitUntil(async () => (await toastText()).includes('已删除「Beta 设计」'), 3000);
  check('row delete: second click deletes item and notifies', (await panel.locator('.item').count()) === 5 && (await readDb()).length === 5 && (await panel.locator('.item', { hasText: 'Beta 设计' }).count()) === 0 && (await toastText()).includes('已删除「Beta 设计」'), { count: await panel.locator('.item').count(), toast: await toastText() });

  // ---- 2. Multi-select mode + batch replay + batch delete ----
  console.log('--- multi-select');
  await panel.locator('.list-head .text-btn', { hasText: '多选' }).click();
  await panel.waitForTimeout(150);
  check('multi-select: enters selection mode with checkboxes and hidden row tools', (await panel.locator('.list-head--selecting').count()) === 1 && (await panel.locator('.select-check').count()) === 5 && (await panel.locator('.item-tools').count()) === 0 && (await panel.locator('.open-btn').count()) === 0 && (await panel.locator('.list-heading').innerText()).includes('已选 0 项'), { head: await panel.locator('.list-head').innerText() });
  check('multi-select: bulk actions disabled with zero selection', (await panel.locator('.bulk-btn--replay').isDisabled()) && (await panel.locator('.bulk-btn--danger').isDisabled()));
  const alphaRow = panel.locator('.item', { hasText: 'Alpha 手册' });
  const gammaRow = panel.locator('.item', { hasText: 'Gamma 笔记' });
  await alphaRow.locator('.item-title').click();
  await gammaRow.locator('.select-check').click();
  await panel.waitForTimeout(120);
  check('multi-select: row click and checkbox toggle selection', (await panel.locator('.select-check.is-checked').count()) === 2 && (await panel.locator('.list-heading').innerText()).includes('已选 2 项') && (await alphaRow.getAttribute('class')).includes('is-selected') && (await gammaRow.getAttribute('class')).includes('is-selected'), { head: await panel.locator('.list-head').innerText(), checked: await panel.locator('.select-check.is-checked').count() });
  check('multi-select: bulk buttons enabled and labelled', !(await panel.locator('.bulk-btn--replay').isDisabled()) && (await panel.locator('.bulk-btn--replay').innerText()).includes('重放选中 2') && !(await panel.locator('.bulk-btn--danger').isDisabled()) && (await panel.locator('.bulk-btn--danger').innerText()).includes('删除选中'), { replay: await panel.locator('.bulk-btn--replay').innerText(), del: await panel.locator('.bulk-btn--danger').innerText() });
  await panel.screenshot({ path: path.join(resultsDir, 'features-multiselect.png') });
  // select all / deselect all
  await panel.locator('.list-head .text-btn', { hasText: '全选' }).click();
  await panel.waitForTimeout(100);
  check('multi-select: select all current list', (await panel.locator('.select-check.is-checked').count()) === 5 && (await panel.locator('.list-heading').innerText()).includes('已选 5 项') && (await panel.locator('.list-head .text-btn', { hasText: '取消全选' }).count()) === 1, await panel.locator('.list-head').innerText());
  await panel.locator('.list-head .text-btn', { hasText: '取消全选' }).click();
  await panel.waitForTimeout(100);
  check('multi-select: deselect all', (await panel.locator('.select-check.is-checked').count()) === 0 && (await panel.locator('.bulk-btn--danger').isDisabled()), await panel.locator('.list-head').innerText());
  // select Alpha + Gamma again and batch replay
  await alphaRow.locator('.select-check').click();
  await gammaRow.locator('.select-check').click();
  await panel.waitForTimeout(100);
  const tabsBeforeReplay = await tabs();
  await panel.locator('.bulk-btn--replay').click();
  await panel.locator('.sheet-panel').waitFor({ state: 'visible' });
  check('batch replay: sheet titled for selected items with 2/0 stats', (await panel.locator('.sheet-head h2').innerText()) === '重放选中项' && (await panel.locator('.stat-num').allInnerTexts()).join(',') === '2,0' && (await panel.locator('[data-action="replay-confirm"]').innerText()).includes('打开 2 个页签'), { title: await panel.locator('.sheet-head h2').innerText(), stats: await panel.locator('.stat-num').allInnerTexts() });
  await panel.screenshot({ path: path.join(resultsDir, 'features-batch-replay.png') });
  await panel.locator('[data-action="replay-confirm"]').click();
  await waitUntil(async () => (await panel.locator('.sheet-panel').count()) === 0, 6000);
  await waitUntil(async () => (await toastText()).includes('已打开 2 个页签'), 4000);
  const tabsAfterReplay = await tabs();
  const localHttpAfter = tabsAfterReplay.filter((t) => t.url && t.url.startsWith(base));
  check('batch replay: opens selected URLs in panel window', tabsAfterReplay.length === tabsBeforeReplay.length + 2 && localHttpAfter.some((t) => t.url === base + '/a') && localHttpAfter.some((t) => t.url === base + '/c'), { before: tabsBeforeReplay.length, after: tabsAfterReplay.length, urls: localHttpAfter.map((t) => t.url) });
  check('batch replay: exits selection mode after finishing', (await panel.locator('.list-head--selecting').count()) === 0 && (await panel.locator('.select-check').count()) === 0 && (await panel.locator('.item').count()) === 5, { head: await panel.locator('.list-head').innerText() });
  await waitUntil(async () => (await panel.locator('.favicon.is-open').count()) === 2, 3000);
  check('batch replay: both items now marked open', (await panel.locator('.favicon.is-open').count()) === 2 && (await readDb()).length === 5, await panel.locator('.favicon.is-open').count());
  // batch delete Delta + Epsilon
  await panel.locator('.list-head .text-btn', { hasText: '多选' }).click();
  await panel.waitForTimeout(120);
  const deltaRow = panel.locator('.item', { hasText: 'Delta 待读' });
  const epsilonRow = panel.locator('.item', { hasText: 'Epsilon 摘录' });
  await deltaRow.locator('.select-check').click();
  await epsilonRow.locator('.select-check').click();
  await panel.waitForTimeout(100);
  const bulkDelete = panel.locator('.bulk-btn--danger');
  await bulkDelete.click();
  await panel.waitForTimeout(150);
  check('batch delete: first click switches to confirm state, nothing deleted', (await bulkDelete.getAttribute('class')).includes('is-confirm') && (await bulkDelete.innerText()).includes('确认删除 2 项') && (await panel.locator('.item').count()) === 5 && (await readDb()).length === 5, { text: await bulkDelete.innerText(), count: await panel.locator('.item').count() });
  await bulkDelete.click();
  await waitUntil(async () => (await panel.locator('.item').count()) === 3, 4000);
  await waitUntil(async () => (await toastText()).includes('已删除 2 条收藏'), 3000);
  const dbAfterBulkDelete = await readDb();
  check('batch delete: second click removes all selected items', dbAfterBulkDelete.length === 3 && dbAfterBulkDelete.map((i) => i.title).join('|') === 'Alpha 手册|Gamma 笔记|Zeta 灵感' && (await panel.locator('.list-head--selecting').count()) === 0 && (await toastText()).includes('已删除 2 条收藏'), { titles: dbAfterBulkDelete.map((i) => i.title), toast: await toastText(), mode: await panel.locator('.list-head').innerText() });
  // reselect opened items -> batch replay should be disabled
  await panel.locator('.list-head .text-btn', { hasText: '多选' }).click();
  await panel.waitForTimeout(120);
  await panel.locator('.item', { hasText: 'Alpha 手册' }).locator('.select-check').click();
  await panel.locator('.item', { hasText: 'Gamma 笔记' }).locator('.select-check').click();
  await panel.waitForTimeout(100);
  check('multi-select: batch replay disabled when all selected are already open', (await panel.locator('.bulk-btn--replay').isDisabled()) && (await panel.locator('.bulk-btn--replay').innerText()).includes('选中项已打开'), await panel.locator('.bulk-btn--replay').innerText());
  await panel.locator('.list-head .text-btn', { hasText: '完成' }).click();
  await panel.waitForTimeout(120);
  check('multi-select: done exits mode', (await panel.locator('.list-head--selecting').count()) === 0 && (await panel.locator('.select-check').count()) === 0 && (await panel.locator('.tool-delete').count()) === 3);

  // ---- 3 + 4. keep-current-page setting and collect-all focus / new-tab rule ----
  console.log('--- keep current page + focus rule');
  await panel.locator('button[aria-label="设置"]').click();
  await panel.locator('.sheet-panel').waitFor({ state: 'visible' });
  const activeSwitch2 = panel.locator('button[role="switch"][aria-label="收纳全部时保留当前页面"]');
  await activeSwitch2.click();
  await waitUntil(async () => (await settingsNow())?.skipActiveTabForAll === true, 2000);
  await waitUntil(async () => (await activeSwitch2.getAttribute('aria-checked')) === 'true', 2000);
  check('settings: keep-current-page turned back on via UI', (await settingsNow())?.skipActiveTabForAll === true && (await activeSwitch2.getAttribute('aria-checked')) === 'true', await settingsNow());
  await panel.locator('.sheet-foot .btn-primary').click();
  await panel.locator('.sheet-panel').waitFor({ state: 'detached' });

  const w2 = await createWindow(base + '/active-page');
  const w2p1 = await createTab(w2.windowId, base + '/p1', { pinned: true });
  const w2p2 = await createTab(w2.windowId, base + '/p2', { pinned: true });
  const w2collect = await createTab(w2.windowId, base + '/collect-me');
  const w2blank = await createTab(w2.windowId, 'about:blank');
  await waitForHttpTabs(w2.windowId, 4);
  await sleep(300);
  await panel.evaluate(async (tabId) => { await chrome.tabs.update(tabId, { active: true }); }, w2.tabId);
  await sleep(150);
  const w2Before = await tabs(w2.windowId);
  check('focus test: setup has pinned tabs, active page, one collectable and about:blank', w2Before.length === 5 && w2Before.filter((t) => t.pinned).length === 2 && w2Before.find((t) => t.active)?.url === base + '/active-page' && w2Before.some((t) => t.url === 'about:blank') && w2Before[w2Before.length - 1]?.url === 'about:blank', w2Before.map((t) => [t.index, t.url, t.pinned, t.active]));
  const w2Res = await panel.evaluate(async (windowId) => await chrome.runtime.sendMessage({ type: 'collect', scope: 'all', windowId }), w2.windowId);
  check('keep active: collects only other web tab, skips pinned/active/internal', w2Res && w2Res.ok && w2Res.added === 1 && w2Res.existing === 0 && w2Res.closed === 1 && w2Res.closedTabs.length === 1 && w2Res.closedTabs[0].url === base + '/collect-me' && w2Res.skippedPinned === 2 && w2Res.skippedActive === 1 && w2Res.skippedUnsupported === 1 && w2Res.openedNewTab === false, w2Res);
  await waitUntil(async () => (await panel.locator('.item').count()) === 4, 4000);
  const w2After = await tabs(w2.windowId);
  check('focus rule: surviving current page keeps focus even though about:blank is further right; no new tab', w2After.length === 4 && w2After.some((t) => t.url === base + '/active-page') && w2After.some((t) => t.url === 'about:blank') && w2After.find((t) => t.active)?.url === base + '/active-page' && !w2After.some((t) => t.url && t.url.startsWith('chrome://newtab')), w2After.map((t) => [t.index, t.url, t.pinned, t.active]));
  const dbAfterW2 = await readDb();
  check('keep active: active page is not added to library, collect-me is', dbAfterW2.length === 4 && dbAfterW2.some((i) => i.url === base + '/collect-me') && !dbAfterW2.some((i) => i.url === base + '/active-page'), dbAfterW2.map((i) => i.url));
  check('keep active: toast mentions kept page, pinned/internal skips and offers undo', (await toastText()).includes('已收纳 1 个页签') && (await toastText()).includes('新增 1') && (await toastText()).includes('跳过 2 个固定页签') && (await toastText()).includes('保留当前页面') && (await toastText()).includes('跳过 1 个内部页面') && (await panel.locator('.toast-action').count()) === 1, await toastText());
  await panel.screenshot({ path: path.join(resultsDir, 'features-keep-active.png') });

  // zero remaining tabs -> new tab. Turn keep-current-page off via storage.
  await panel.evaluate(async () => {
    const stored = (await chrome.storage.local.get('settings')).settings || {};
    await chrome.storage.local.set({ settings: { ...stored, skipActiveTabForAll: false } });
  });
  await waitUntil(async () => (await settingsNow())?.skipActiveTabForAll === false, 2000);
  const w3 = await createWindow(base + '/solo-1');
  const w3b = await createTab(w3.windowId, base + '/solo-2');
  const w3Before = await waitForHttpTabs(w3.windowId, 2);
  await sleep(300);
  const tabCountBeforeW3 = (await tabs()).length;
  const w3Res = await panel.evaluate(async (windowId) => await chrome.runtime.sendMessage({ type: 'collect', scope: 'all', windowId }), w3.windowId);
  check('no-remaining: both tabs collected and one replacement tab created', w3Res && w3Res.ok && w3Res.added === 2 && w3Res.closed === 2 && w3Res.openedNewTab === true && w3Res.skippedActive === 0 && w3Res.skippedPinned === 0 && w3Res.skippedUnsupported === 0, w3Res);
  const w3After = await tabs(w3.windowId);
  check('no-remaining: window has exactly one active new tab', w3After.length === 1 && w3After[0].url.startsWith('chrome://newtab') && w3After[0].active === true, w3After.map((t) => [t.url, t.active]));
  await waitUntil(async () => (await panel.locator('.item').count()) === 6, 4000);
  await sleep(150);
  // clean up the tabs opened by batch replay in the panel window? not needed.

  // existing blank new tab is replaced even when pinned tabs remain; focus rightmost remaining (pinned)
  const w4 = await createWindow(base + '/extra');
  const w4Pin = await createTab(w4.windowId, base + '/p1?pin4', { pinned: true });
  await panel.evaluate(async (windowId) => { await chrome.tabs.create({ windowId, url: 'chrome://newtab/', active: false }); }, w4.windowId);
  await waitForHttpTabs(w4.windowId, 1);
  await sleep(300);
  const w4Before = await tabs(w4.windowId);
  check('replacement test: setup has pinned tab, one web tab and an existing blank new tab', w4Before.length === 3 && w4Before.filter((t) => t.pinned).length === 1 && w4Before.some((t) => t.url.startsWith('chrome://newtab')) && w4Before.some((t) => t.url === base + '/extra'), w4Before.map((t) => [t.index, t.url, t.pinned, t.active]));
  const w4Res = await panel.evaluate(async (windowId) => await chrome.runtime.sendMessage({ type: 'collect', scope: 'all', windowId }), w4.windowId);
  check('replacement test: collects web tab, skips pinned, counts no internal page', w4Res && w4Res.ok && w4Res.added === 1 && w4Res.closed === 1 && w4Res.skippedPinned === 1 && w4Res.skippedActive === 0 && w4Res.skippedUnsupported === 0 && w4Res.openedNewTab === false, w4Res);
  const w4After = await tabs(w4.windowId);
  check('replacement test: old blank tab removed, no new tab, only pinned tab remains active', w4After.length === 1 && w4After[0].pinned === true && w4After[0].url === base + '/p1?pin4' && w4After[0].active === true, w4After.map((t) => [t.url, t.pinned, t.active]));


  // current page is collected (keep-current-page off): fall back to the rightmost remaining tab
  const w5 = await createWindow(base + '/extra2');
  const w5Pin = await createTab(w5.windowId, base + '/p1?pin5', { pinned: true });
  await panel.evaluate(async (windowId) => { await chrome.tabs.create({ windowId, url: 'about:blank', active: false }); }, w5.windowId);
  await waitForHttpTabs(w5.windowId, 1);
  await sleep(300);
  const w5Before = await tabs(w5.windowId);
  check('fallback focus test: setup current web page, pinned tab and about:blank to the right', w5Before.length === 3 && w5Before.filter((t) => t.pinned).length === 1 && w5Before.find((t) => t.active)?.url === base + '/extra2' && w5Before[w5Before.length - 1]?.url === 'about:blank', w5Before.map((t) => [t.index, t.url, t.pinned, t.active]));
  const w5Res = await panel.evaluate(async (windowId) => await chrome.runtime.sendMessage({ type: 'collect', scope: 'all', windowId }), w5.windowId);
  check('fallback focus test: current page collected, pinned skipped, about:blank unsupported', w5Res && w5Res.ok && w5Res.added === 1 && w5Res.closed === 1 && w5Res.closedTabs.length === 1 && w5Res.closedTabs[0].url === base + '/extra2' && w5Res.skippedPinned === 1 && w5Res.skippedActive === 0 && w5Res.skippedUnsupported === 1 && w5Res.openedNewTab === false, w5Res);
  const w5After = await tabs(w5.windowId);
  check('fallback focus test: current page gone, focus moves to rightmost remaining (about:blank), no extra new tab', w5After.length === 2 && !w5After.some((t) => t.url === base + '/extra2') && w5After.some((t) => t.pinned && t.url === base + '/p1?pin5') && w5After.find((t) => t.active)?.url === 'about:blank' && !w5After.some((t) => t.url && t.url.startsWith('chrome://newtab')), w5After.map((t) => [t.index, t.url, t.pinned, t.active]));

  // ---- 5. shortcuts UI + keyboard command handlers ----
  console.log('--- shortcuts');
  await panel.evaluate(async () => {
    const stored = (await chrome.storage.local.get('settings')).settings || {};
    await chrome.storage.local.set({ settings: { ...stored, skipActiveTabForAll: true, skipPinned: true } });
  });
  await waitUntil(async () => (await settingsNow())?.skipActiveTabForAll === true && (await settingsNow())?.skipPinned === true, 2000);
  await panel.bringToFront();
  await panel.locator('button[aria-label="设置"]').click();
  await panel.locator('.sheet-panel').waitFor({ state: 'visible' });
  await panel.waitForTimeout(250);
  const shortcutRows = panel.locator('.shortcut-row');
  const shortcutKeys = await panel.locator('.shortcut-key').allInnerTexts();
  const shortcutListText = await panel.locator('.shortcut-list').innerText();
  check('settings: shortcut section lists both commands with default keys', (await shortcutRows.count()) === 2 && shortcutListText.includes('收藏当前页（不关闭）') && shortcutListText.includes('收纳本窗口全部页签') && shortcutKeys.includes('Alt+Shift+S') && shortcutKeys.includes('Alt+Shift+Q'), { keys: shortcutKeys, text: shortcutListText });
  const manageShortcutsBtn = panel.locator('button', { hasText: '管理快捷键' });
  await manageShortcutsBtn.scrollIntoViewIfNeeded();
  await manageShortcutsBtn.click();
  const shortcutPageOpened = await waitUntil(async () => (await tabs()).some((t) => t.url && t.url.startsWith('chrome://extensions/shortcuts')), 3000);
  check('settings: manage shortcuts opens browser shortcuts page', !!shortcutPageOpened);
  await panel.bringToFront();
  await panel.locator('.sheet-foot .btn-primary').click();
  await panel.locator('.sheet-panel').waitFor({ state: 'detached' });

  const w6 = await createWindow(base + '/cmd-a');
  const w6b = await createTab(w6.windowId, base + '/cmd-b');
  await waitForHttpTabs(w6.windowId, 2);
  await sleep(350);
  const w6Before = await tabs(w6.windowId);
  check('command setup: last focused window has cmd-a active and cmd-b', w6Before.length === 2 && w6Before.find((t) => t.active)?.url === base + '/cmd-a' && w6Before.some((t) => t.url === base + '/cmd-b'), w6Before.map((t) => [t.url, t.active]));
  const dbCountBeforeCmd = (await readDb()).length;
  const cmdCollect = await panel.evaluate(async () => await chrome.runtime.sendMessage({ type: 'run-command', command: 'collect-all-tabs' }));
  check('command: collect-all-tabs collects other tabs and keeps current page', cmdCollect && cmdCollect.ok && cmdCollect.scope === 'all' && cmdCollect.closed === 1 && cmdCollect.closedTabs.length === 1 && cmdCollect.closedTabs[0].url === base + '/cmd-b' && cmdCollect.skippedActive === 1 && cmdCollect.openedNewTab === false, cmdCollect);
  const w6AfterCollect = await tabs(w6.windowId);
  check('command: collect-all-tabs leaves current page active and no new tab', w6AfterCollect.length === 1 && w6AfterCollect[0].url === base + '/cmd-a' && w6AfterCollect[0].active === true, w6AfterCollect.map((t) => [t.url, t.active]));
  await waitUntil(async () => (await readDb()).length === dbCountBeforeCmd + 1, 3000);
  const dbAfterCmdCollect = await readDb();
  check('command: collect-all-tabs saved only cmd-b, cmd-a stays out of library', dbAfterCmdCollect.length === dbCountBeforeCmd + 1 && dbAfterCmdCollect.some((i) => i.url === base + '/cmd-b') && !dbAfterCmdCollect.some((i) => i.url === base + '/cmd-a'), dbAfterCmdCollect.map((i) => i.url));
  const cmdSave = await panel.evaluate(async () => await chrome.runtime.sendMessage({ type: 'run-command', command: 'save-current-tab' }));
  check('command: save-current-tab saves without closing current tab', cmdSave && cmdSave.ok && cmdSave.scope === 'single' && cmdSave.added === 1 && cmdSave.closed === 0 && cmdSave.message.includes('已收藏'), cmdSave);
  const w6AfterSave = await tabs(w6.windowId);
  await waitUntil(async () => (await readDb()).length === dbCountBeforeCmd + 2, 3000);
  check('command: current tab remains open and is now in library', w6AfterSave.length === 1 && w6AfterSave[0].url === base + '/cmd-a' && (await readDb()).some((i) => i.url === base + '/cmd-a'), { tabs: w6AfterSave.map((t) => t.url), db: (await readDb()).map((i) => i.url) });

  // ---- 6. header collect button keeps the visible current page ----
  console.log('--- header button keeps current page');
  await panel.bringToFront();
  const panelUrl = panel.url();
  const pWindowId = await panel.evaluate(async () => (await chrome.windows.getCurrent()).id);
  await panel.evaluate(async ({ windowId, panelUrl }) => {
    const list = await chrome.tabs.query({ windowId });
    const ids = list.filter((t) => t.url !== panelUrl && typeof t.id === 'number').map((t) => t.id);
    if (ids.length) await chrome.tabs.remove(ids);
  }, { windowId: pWindowId, panelUrl });
  await sleep(250);
  const headerCurrentId = await panel.evaluate(async ({ windowId, url }) => (await chrome.tabs.create({ windowId, url, active: false })).id, { windowId: pWindowId, url: base + '/header-current' });
  await panel.evaluate(async ({ windowId, url }) => { await chrome.tabs.create({ windowId, url, active: false }); }, { windowId: pWindowId, url: base + '/header-other' });
  await waitForHttpTabs(pWindowId, 2);
  await sleep(300);
  await panel.evaluate(async ({ tabId }) => { await chrome.tabs.update(tabId, { active: true }); }, { tabId: headerCurrentId });
  await sleep(180);
  const hBefore = await tabs(pWindowId);
  check('header test setup: panel tab + active current page + other page', hBefore.length === 3 && hBefore.find((t) => t.active)?.url === base + '/header-current', hBefore.map((t) => [t.url, t.active]));
  const beforeHeaderDb = await readDb();
  const clickedHeader = await panel.evaluate(() => {
    const btn = document.querySelector('.side-actions .icon-btn--soft');
    if (!(btn instanceof HTMLElement)) return false;
    btn.click();
    return true;
  });
  check('header test: collect-all button clicked while panel tab is in background', clickedHeader);
  await waitUntil(async () => (await readDb()).some((i) => i.url === base + '/header-other'), 5000);
  await waitUntil(async () => (await tabs(pWindowId)).length === 2, 3000);
  await sleep(250);
  const hAfter = await tabs(pWindowId);
  const dbAfterHeader = await readDb();
  check('header test: current page survives, stays active, other tab collected, no extra new tab', hAfter.length === 2 && hAfter.some((t) => t.url === panelUrl) && hAfter.some((t) => t.url === base + '/header-current' && t.active === true) && !hAfter.some((t) => t.url === base + '/header-other') && !hAfter.some((t) => t.url && t.url.startsWith('chrome://newtab')), hAfter.map((t) => [t.url, t.active]));
  check('header test: library gains other page but not current page; toast mentions kept page', dbAfterHeader.length === beforeHeaderDb.length + 1 && dbAfterHeader.some((i) => i.url === base + '/header-other') && !dbAfterHeader.some((i) => i.url === base + '/header-current') && (await toastText()).includes('保留当前页面'), { before: beforeHeaderDb.length, after: dbAfterHeader.length, toast: await toastText() });

  // ---- 7. domain filter dropdown ----
  console.log('--- domain filter');
  await panel.evaluate(async () => {
    const stored = (await chrome.storage.local.get('settings')).settings || {};
    await chrome.storage.local.set({ settings: { ...stored, skipActiveTabForAll: false, skipPinned: true } });
  });
  await waitUntil(async () => (await settingsNow())?.skipActiveTabForAll === false, 2000);
  const wd = await createWindow(altBase + '/dom-a');
  await createTab(wd.windowId, base + '/dom-b');
  await createTab(wd.windowId, altBase + '/dom-c');
  await waitForHttpTabs(wd.windowId, 3);
  await sleep(300);
  const wdBefore = await tabs(wd.windowId);
  check('domain test setup: two hosts across three tabs', wdBefore.length === 3 && wdBefore.filter((t) => t.url && t.url.startsWith(altBase)).length === 2 && wdBefore.filter((t) => t.url && t.url.startsWith(base)).length === 1, wdBefore.map((t) => t.url));
  const wdRes = await panel.evaluate(async (windowId) => await chrome.runtime.sendMessage({ type: 'collect', scope: 'all', windowId }), wd.windowId);
  check('domain test: collects tabs from both hosts', wdRes && wdRes.ok && wdRes.closed === 3 && wdRes.closedTabs.length === 3 && wdRes.openedNewTab === true, wdRes);
  await waitUntil(async () => (await readDb()).length === dbAfterHeader.length + 3, 5000);
  const totalDb = await readDb();
  await panel.bringToFront();
  await panel.waitForTimeout(250);
  const domainSelect = panel.locator('#domainFilter');
  const optionTexts = await domainSelect.locator('option').allInnerTexts();
  check('domain filter: dropdown sits directly under the search box and lists detected hosts', (await domainSelect.count()) === 1 && (await panel.locator('.search-wrap + .domain-row').count()) === 1 && optionTexts.includes('全部域名（' + totalDb.length + '）') && optionTexts.includes('127.0.0.1（' + (totalDb.length - 2) + '）') && optionTexts.includes('127.0.0.2（2）'), optionTexts);
  await domainSelect.selectOption('127.0.0.2');
  await panel.waitForTimeout(200);
  const titlesAlt = await orderTitles();
  check('domain filter: selecting 127.0.0.2 shows only its two items and disables sorting', titlesAlt.length === 2 && titlesAlt.includes('Domain A Page') && titlesAlt.includes('Domain C Page') && (await panel.locator('.list-heading').innerText()).replace(/\n/g, ' ').includes('筛选结果 2 / ' + totalDb.length + ' 条') && (await panel.locator('.sort-hint').innerText()).includes('清除筛选后可排序'), { titles: titlesAlt, head: await panel.locator('.list-heading').innerText() });
  await panel.locator('#searchInput').fill('dom-a');
  await panel.waitForTimeout(200);
  check('domain filter: search combines with domain and updates option counts', (await panel.locator('.item').count()) === 1 && (await orderTitles())[0] === 'Domain A Page', { titles: await orderTitles(), query: await panel.locator('#searchInput').inputValue() });
  const filteredOptionTexts = await domainSelect.locator('option').allInnerTexts();
  check('domain filter: option counts respect search', filteredOptionTexts.includes('全部域名（1）') && filteredOptionTexts.includes('127.0.0.2（1）'), filteredOptionTexts);
  await panel.locator('.search-clear').click();
  await panel.waitForTimeout(200);
  check('domain filter: clearing search keeps selected domain', (await domainSelect.inputValue()) === '127.0.0.2' && (await panel.locator('.item').count()) === 2);
  await domainSelect.selectOption('127.0.0.1');
  await panel.waitForTimeout(200);
  const titlesLocal = await orderTitles();
  check('domain filter: switching host filters accordingly', (await domainSelect.inputValue()) === '127.0.0.1' && titlesLocal.length === totalDb.length - 2 && !titlesLocal.includes('Domain A Page') && !titlesLocal.includes('Domain C Page'), { count: titlesLocal.length, titles: titlesLocal.slice(0, 5) });
  await panel.locator('.tag-chip--untagged').click();
  await panel.waitForTimeout(150);
  check('domain filter: combines with untagged filter and keeps domain', (await domainSelect.inputValue()) === '127.0.0.1' && (await panel.locator('.tag-chip--untagged.is-selected').count()) === 1 && (await panel.locator('.item').count()) === totalDb.length - 2);
  await panel.locator('.tag-chip--all').click();
  await panel.waitForTimeout(150);
  check('domain filter: all tag chip clears untagged but keeps domain', (await domainSelect.inputValue()) === '127.0.0.1' && (await panel.locator('.item').count()) === totalDb.length - 2);
  await domainSelect.selectOption('');
  await panel.waitForTimeout(200);
  check('domain filter: all domains restores full list and drag hint', (await panel.locator('.item').count()) === totalDb.length && (await panel.locator('.sort-hint').innerText()).includes('拖动右侧手柄排序') && (await panel.locator('.tag-chip--untagged.is-selected').count()) === 0, { count: await panel.locator('.item').count(), total: totalDb.length, hint: await panel.locator('.sort-hint').innerText() });
  await panel.screenshot({ path: path.join(resultsDir, 'features-domain-filter.png') });

  // ---- 8. favicon: real tab icon only, no placeholder icons ----
  console.log('--- favicon storage');
  const w7 = await createWindow(base + '/no-icon');
  await waitUntil(async () => {
    const list = await tabs(w7.windowId);
    return list.length === 1 && list[0].title === 'No Icon Page';
  }, 5000);
  await sleep(300);
  const noIconTab = await tabs(w7.windowId);
  check('icon test setup: no-icon page has no tab favIconUrl', noIconTab.length === 1 && noIconTab[0].favIconUrl === '', noIconTab.map((t) => [t.title, t.favIconUrl]));
  const iconsBeforeNoIcon = await iconCount();
  const saveNoIcon1 = await panel.evaluate(async () => await chrome.runtime.sendMessage({ type: 'run-command', command: 'save-current-tab' }));
  await waitUntil(async () => (await readDb()).some((i) => i.url === base + '/no-icon'), 4000);
  await sleep(150);
  const noIconItem = (await readDb()).find((i) => i.url === base + '/no-icon');
  check('icon test: page without favicon stores item but no icon record', saveNoIcon1 && saveNoIcon1.ok && saveNoIcon1.added === 1 && noIconItem && noIconItem.iconId === null && (await iconCount()) === iconsBeforeNoIcon, { result: saveNoIcon1, item: noIconItem, iconsBefore: iconsBeforeNoIcon, iconsAfter: await iconCount() });
  await sleep(250);
  const saveNoIcon2 = await panel.evaluate(async () => await chrome.runtime.sendMessage({ type: 'run-command', command: 'save-current-tab' }));
  await sleep(250);
  const noIconItem2 = (await readDb()).find((i) => i.url === base + '/no-icon');
  check('icon test: re-saving a no-icon page still stores no icon', saveNoIcon2 && saveNoIcon2.ok && saveNoIcon2.existing === 1 && noIconItem2.iconId === null && (await iconCount()) === iconsBeforeNoIcon, { result: saveNoIcon2, item: noIconItem2, icons: await iconCount() });

  const w8 = await createWindow(base + '/slow-icon');
  await waitUntil(async () => {
    const list = await tabs(w8.windowId);
    return list.length === 1 && list[0].title === 'Slow Icon Page';
  }, 5000);
  await sleep(200);
  const slowTabBefore = await tabs(w8.windowId);
  check('icon test setup: slow-icon page has title but no favIconUrl yet', slowTabBefore.length === 1 && slowTabBefore[0].title === 'Slow Icon Page' && slowTabBefore[0].favIconUrl === '', slowTabBefore.map((t) => [t.title, t.favIconUrl]));
  const iconsBeforeSlow = await iconCount();
  const saveSlow1 = await panel.evaluate(async () => await chrome.runtime.sendMessage({ type: 'run-command', command: 'save-current-tab' }));
  await waitUntil(async () => (await readDb()).some((i) => i.url === base + '/slow-icon'), 4000);
  await sleep(200);
  const slowItem1 = (await readDb()).find((i) => i.url === base + '/slow-icon');
  check('icon test: tab without a loaded favicon stores no placeholder icon', saveSlow1 && saveSlow1.ok && saveSlow1.added === 1 && slowItem1 && slowItem1.iconId === null && (await iconCount()) === iconsBeforeSlow, { result: saveSlow1, item: slowItem1, iconsBefore: iconsBeforeSlow, iconsAfter: await iconCount() });
  releaseSlowFav();
  await waitUntil(async () => {
    const list = await tabs(w8.windowId);
    return list.length === 1 && !!list[0].favIconUrl;
  }, 6000);
  const slowTabLoaded = await tabs(w8.windowId);
  check('icon test setup: slow favicon finished loading on the tab', slowTabLoaded.length === 1 && slowTabLoaded[0].favIconUrl.length > 0, slowTabLoaded.map((t) => [t.title, t.favIconUrl]));
  await sleep(200);
  const expectedSlowHash = await panel.evaluate(async (url) => {
    const res = await fetch(chrome.runtime.getURL('_favicon/') + '?pageUrl=' + encodeURIComponent(url) + '&size=32');
    const buf = await res.arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', buf);
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }, base + '/slow-icon');
  const saveSlow2 = await panel.evaluate(async () => await chrome.runtime.sendMessage({ type: 'run-command', command: 'save-current-tab' }));
  await waitUntil(async () => {
    const item = (await readDb()).find((i) => i.url === base + '/slow-icon');
    return !!(item && item.iconId);
  }, 5000);
  const slowItem2 = (await readDb()).find((i) => i.url === base + '/slow-icon');
  const storedSlowIcon = slowItem2 ? await iconDigestForItem(slowItem2.id) : null;
  check('icon test: re-collecting after the favicon loads attaches the real tab icon', saveSlow2 && saveSlow2.ok && saveSlow2.existing === 1 && slowItem2 && slowItem2.iconId !== null && (await iconCount()) === iconsBeforeSlow + 1 && storedSlowIcon && storedSlowIcon.hash === expectedSlowHash && storedSlowIcon.size > 0, { result: saveSlow2, item: slowItem2, stored: storedSlowIcon, expectedHash: expectedSlowHash, iconsBefore: iconsBeforeSlow, iconsAfter: await iconCount() });

  // final normal state screenshot
  await panel.bringToFront();
  await sleep(300);
  await panel.screenshot({ path: path.join(resultsDir, 'features-final.png') });

  check('no page errors', pageErrors.length === 0, pageErrors);
  console.log('CHECKS_DONE FAILURES', failures);
  await context.close();
  server.close();
  process.exit(failures ? 1 : 0);
}
main().catch((error) => { console.error('FATAL', error); process.exit(2); });
