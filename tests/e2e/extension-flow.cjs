// End-to-end regression for the built extension (dist/). See README for how to run.
const { chromium } = require('playwright');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const favicon = fs.readFileSync(path.resolve(__dirname, '../../public/icon/32.png'));
const resultsDir = path.resolve(__dirname, '../../test-results');
fs.mkdirSync(resultsDir, { recursive: true });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const titlesMap = {
  '/pinned': 'Pinned 收件箱',
  '/a': 'Alpha 设计指南',
  '/b': 'Beta 待读',
  '/c': 'Gamma 精读',
  '/d': 'Delta 笔记',
  '/e': 'Epsilon 前端'
};
let failures = 0;
const checks = [];
function check(name, cond, detail) {
  if (cond) { checks.push({name, pass:true}); console.log('PASS', name); }
  else { failures++; checks.push({name, pass:false, detail}); console.log('FAIL', name, detail === undefined ? '' : JSON.stringify(detail)); }
}
async function waitUntil(fn, timeout = 6000, interval = 100) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try { last = await fn(); if (last) return last; } catch (e) { last = 'ERR:' + e.message; }
    await sleep(interval);
  }
  return last;
}
async function main() {
  const server = http.createServer((req, res) => {
    const path = req.url.split('#')[0].split('?')[0];
    if (path === '/fav.png') { res.writeHead(200, {'content-type':'image/png'}); res.end(favicon); return; }
    const title = titlesMap[path] || 'Test Page';
    res.writeHead(200, {'content-type':'text/html; charset=utf-8'});
    res.end('<!doctype html><html><head><meta charset="utf-8"><title>' + title + '</title><link rel="icon" type="image/png" href="/fav.png"></head><body><h1>' + title + '</h1><p>content</p></body></html>');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'iwr-e2e-'));
  const ext = path.resolve(__dirname, '../../dist');
  const launchOptions = {
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-crash-reporter', '--disable-extensions-except=' + ext, '--load-extension=' + ext],
    viewport: { width: 420, height: 820 }
  };
  // Set CHROME_PATH to use an installed Chromium 150+; otherwise use Playwright's
  // full Chromium channel (run: npx playwright install chromium).
  if (process.env.CHROME_PATH) launchOptions.executablePath = process.env.CHROME_PATH;
  else launchOptions.channel = process.env.IWR_CHANNEL || 'chromium';
  const context = await chromium.launchPersistentContext(profile, launchOptions);
  let workers = context.serviceWorkers();
  if (!workers.length) workers = [await context.waitForEvent('serviceworker', { timeout: 15000 })];
  const bg = workers[0];
  const extId = new URL(bg.url()).host;
  const panel = context.pages()[0] || await context.newPage();
  const pageErrors = [];
  panel.on('console', m => { if (m.type() === 'error') pageErrors.push('console: ' + m.text().slice(0,300)); });
  panel.on('pageerror', e => pageErrors.push('pageerror: ' + e.message));
  await panel.goto('chrome-extension://' + extId + '/sidepanel.html');
  await panel.bringToFront();
  await panel.waitForTimeout(600);
  check('empty state initial', await panel.locator('.empty-state').isVisible() && (await panel.locator('.empty-state h3').innerText()) === '还没有收藏');
  check('extension page title', (await panel.title()) === 'I Will Read');
  check('manifest: display name is I Will Read (side panel header)', (await panel.evaluate(() => chrome.runtime.getManifest().name)) === 'I Will Read');
  const shortcutInfo = await panel.evaluate(async () => await chrome.commands.getAll());
  const saveShortcut = shortcutInfo.find(c => c.name === 'save-current-tab');
  const collectShortcut = shortcutInfo.find(c => c.name === 'collect-all-tabs');
  check('commands: save current / collect all registered with default shortcuts', saveShortcut && collectShortcut && saveShortcut.shortcut === 'Alt+Shift+S' && collectShortcut.shortcut === 'Alt+Shift+Q', shortcutInfo);
  check('browser: showDirectoryPicker available in panel', await panel.evaluate(() => typeof window.showDirectoryPicker === 'function'));

  const winId = await panel.evaluate(async () => (await chrome.windows.getCurrent()).id);
  const createTab = async (url, opts = {}) => panel.evaluate(async ({ url, opts, winId }) => (await chrome.tabs.create({ url, windowId: winId, active: false, ...opts })).id, { url, opts, winId });
  const tabs = async () => panel.evaluate(async () => (await chrome.tabs.query({})).sort((a,b)=>a.index-b.index).map(t => ({ id:t.id, url:t.url, title:t.title, index:t.index, pinned:!!t.pinned, active:!!t.active, windowId:t.windowId, lastAccessed:t.lastAccessed })));
  const readDb = async () => panel.evaluate(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open('i-will-read'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const readAll = (store, index) => new Promise((res, rej) => { const t = db.transaction(store, 'readonly'); const s = t.objectStore(store); const r = index ? s.index(index).getAll() : s.getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const readKv = (key) => new Promise((res, rej) => { const t = db.transaction('kv', 'readonly'); const r = t.objectStore('kv').get(key); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const items = await readAll('items', 'by-sort');
    const icons = await readAll('icons');
    const pending = await readKv('mirrorPending');
    return { items: items.map(i => ({ id:i.id, title:i.title, url:i.url, urlKey:i.urlKey, tags:i.tags, note:i.note, iconId:i.iconId, sortKey:i.sortKey })), iconCount: icons.length, pending };
  });
  const settingsNow = async () => panel.evaluate(async () => (await chrome.storage.local.get('settings')).settings || null);
  const orderTitles = async () => panel.locator('.item .item-title').allInnerTexts();
  const toastText = async () => (await panel.locator('.toast').innerText().catch(() => '')).replace(/\n/g, ' ');

  // Setup tabs in one window: panel extension tab + pinned + a..e
  const pinnedId = await createTab(base + '/pinned', { pinned: true, index: 0 });
  const ids = {};
  for (const key of ['a','b','c','d','e']) ids[key] = await createTab(base + '/' + key + (key === 'c' ? '#/route' : key === 'd' ? '?ref=test' : ''));
  const loaded = await waitUntil(async () => {
    const list = await tabs();
    const httpTabs = list.filter(t => t.url && t.url.startsWith(base));
    return httpTabs.length === 6 && httpTabs.every(t => t.title && !t.title.startsWith('http') && t.title !== 'Test Page') && httpTabs.every(t => t.status === 'complete' || t.title) ? list : null;
  }, 8000, 150);
  let list = loaded || await tabs();
  check('setup tabs present', list.filter(t => t.url && t.url.startsWith(base)).length === 6, list.map(t => [t.index, t.url, t.title]));
  await sleep(900);

  // 1. collect after B
  console.log('--- collect after');
  const res1 = await panel.evaluate(async ({ targetId, winId }) => await chrome.runtime.sendMessage({ type:'collect', scope:'after', targetTabId: targetId, windowId: winId }), { targetId: ids.b, winId });
  check('after: result counts', res1 && res1.ok && res1.added === 3 && res1.existing === 0 && res1.closed === 3 && res1.skippedPinned === 0 && res1.skippedUnsupported === 0 && res1.openedNewTab === false, res1);
  await waitUntil(async () => (await panel.locator('.item').count()) === 3, 4000);
  check('after: UI titles order', JSON.stringify(await orderTitles()) === JSON.stringify(['Gamma 精读','Delta 笔记','Epsilon 前端']), await orderTitles());
  check('after: toast', (await toastText()).includes('已收纳 3 个页签') && (await toastText()).includes('新增 3') && (await toastText()).includes('撤销关闭'), await toastText());
  list = await tabs();
  check('after: remaining tabs', JSON.stringify(list.map(t => t.url)) === JSON.stringify([base + '/pinned', panel.url(), base + '/a', base + '/b']), list.map(t => t.url));
  check('after: B is active', list.find(t => t.id === ids.b)?.active === true, list.map(t => [t.url, t.active]));
  check('after: footer stats', (await panel.locator('.foot-sub').innerText()) === '可重放 3 · 已打开 0' && (await panel.locator('.replay-btn').innerText()).includes('重放 3 个页签'), [await panel.locator('.foot-sub').innerText(), await panel.locator('.replay-btn').innerText()]);
  check('after: header counts', (await panel.locator('.brand-sub').innerText()).includes('3 条收藏 · 0 个页签已打开'), await panel.locator('.brand-sub').innerText());
  await sleep(500);
  const imgInfo = await panel.evaluate(() => Array.from(document.querySelectorAll('.item img')).map(i => ({ complete:i.complete, nw:i.naturalWidth })));
  check('after: favicons rendered', imgInfo.length === 3 && imgInfo.every(i => i.complete && i.nw > 0), imgInfo);
  let db = await readDb();
  check('after: DB items', db.items.length === 3 && db.items.map(i => i.title).join('|') === 'Gamma 精读|Delta 笔记|Epsilon 前端' && db.items[0].note === '' && db.items[0].tags.length === 0, db.items.map(i => i.title));
  check('after: hash URL preserved', db.items[0].url.endsWith('/c#/route'), db.items[0].url);
  check('after: mirror pending 3', db.pending === 3, db.pending);
  await panel.screenshot({ path: path.join(resultsDir, '01-list.png') });

  // 2. collect before B
  console.log('--- collect before');
  const res2 = await panel.evaluate(async ({ targetId, winId }) => await chrome.runtime.sendMessage({ type:'collect', scope:'before', targetTabId: targetId, windowId: winId }), { targetId: ids.b, winId });
  check('before: result counts', res2 && res2.ok && res2.added === 1 && res2.existing === 0 && res2.closed === 1 && res2.skippedPinned === 1 && res2.skippedUnsupported === 1, res2);
  await waitUntil(async () => (await panel.locator('.item').count()) === 4, 4000);
  check('before: UI order new at top', JSON.stringify(await orderTitles()) === JSON.stringify(['Alpha 设计指南','Gamma 精读','Delta 笔记','Epsilon 前端']), await orderTitles());
  check('before: toast counts', (await toastText()).includes('已收纳 1 个页签') && (await toastText()).includes('跳过 1 个固定页签') && (await toastText()).includes('跳过 1 个内部页面'), await toastText());
  list = await tabs();
  check('before: remaining tabs', JSON.stringify(list.map(t => t.url)) === JSON.stringify([base + '/pinned', panel.url(), base + '/b']), list.map(t => t.url));
  check('before: B active', list.find(t => t.id === ids.b)?.active === true);

  // 3. duplicate collection
  console.log('--- duplicate collect');
  await createTab(base + '/c#/route');
  await sleep(500);
  const res3 = await panel.evaluate(async ({ targetId, winId }) => await chrome.runtime.sendMessage({ type:'collect', scope:'after', targetTabId: targetId, windowId: winId }), { targetId: ids.b, winId });
  check('dup: result counts', res3 && res3.ok && res3.added === 0 && res3.existing === 1 && res3.closed === 1, res3);
  await waitUntil(async () => (await toastText()).includes('已收纳 1 个页签') && (await toastText()).includes('已存在 1'), 3000);
  check('dup: toast', (await toastText()).includes('已收纳 1 个页签') && (await toastText()).includes('已存在 1'), await toastText());
  db = await readDb();
  check('dup: DB still 4 items', db.items.length === 4, db.items.length);
  list = await tabs();
  check('dup: duplicate tab closed', JSON.stringify(list.map(t => t.url)) === JSON.stringify([base + '/pinned', panel.url(), base + '/b']), list.map(t => t.url));

  // 4. edit Gamma with note + tags, hover note card
  console.log('--- edit + note card');
  await panel.bringToFront();
  const gammaRow = panel.locator('.item', { hasText: 'Gamma 精读' });
  await gammaRow.locator('.item-title').click();
  await panel.locator('.inline-editor').waitFor({ state: 'visible' });
  check('edit: clicking the card expands an inline editor (no bottom sheet)', (await panel.locator('.inline-editor').isVisible()) && (await panel.locator('.sheet-panel').count()) === 0 && (await gammaRow.getAttribute('class')).includes('is-editing'));
  check('edit: title focused', await panel.evaluate(() => document.activeElement && document.activeElement.id === 'editTitleInput'));
  await panel.locator('#editTitleInput').fill('Gamma 精读笔记');
  await panel.locator('#editNoteInput').fill('重点看第三章：检索增强生成。\n结合上次的读书会提纲再整理一遍。');
  await panel.locator('#tagInput').fill('稍后读');
  await panel.locator('#tagInput').press('Enter');
  await panel.locator('#tagInput').fill('前端');
  await panel.locator('#tagInput').press('Enter');
  await panel.locator('#tagInput').fill('稍后读');
  await panel.locator('#tagInput').press('Enter');
  check('edit: duplicate tag error + input cleared', (await panel.locator('.field-error').innerText().catch(() => '')).includes('已经添加过了') && (await panel.locator('#tagInput').inputValue()) === '', [await panel.locator('.field-error').innerText().catch(() => ''), await panel.locator('#tagInput').inputValue()]);
  await panel.locator('#tagInput').fill('临时');
  await panel.locator('#tagInput').press('Enter');
  await panel.locator('button[aria-label="移除标签：临时"]').click();
  await panel.waitForTimeout(80);
  check('edit: tag remove button works', (await panel.locator('.tag-edit', { hasText: '临时' }).count()) === 0);
  await panel.screenshot({ path: path.join(resultsDir, '02-edit.png') });
  await panel.locator('[data-action="save-edit"]').click();
  await panel.locator('.inline-editor').waitFor({ state: 'detached' });
  check('edit: toast saved', (await toastText()).includes('已保存修改'), await toastText());
  const gammaEdited = panel.locator('.item', { hasText: 'Gamma 精读笔记' });
  check('edit: row updated', (await gammaEdited.count()) === 1 && (await gammaEdited.innerText()).includes('稍后读') && (await gammaEdited.innerText()).includes('前端') && (await gammaEdited.innerText()).includes('备注'), await gammaEdited.innerText());
  db = await readDb();
  const gammaItem = db.items.find(i => i.title === 'Gamma 精读笔记');
  check('edit: DB saved', gammaItem && gammaItem.note.includes('检索增强生成') && gammaItem.tags.join(',') === '稍后读,前端', gammaItem);
  // hover note
  await gammaEdited.hover();
  await panel.waitForTimeout(520);
  const noteVisible = await panel.locator('.note-card').isVisible();
  check('note: card visible on hover', noteVisible && (await panel.locator('.note-card').innerText()).includes('检索增强生成'), await panel.locator('.note-card').innerText().catch(() => ''));
  const noteRect = await panel.locator('.note-card').boundingBox();
  check('note: card within viewport', noteRect && noteRect.x >= 0 && noteRect.y >= 0 && noteRect.x + noteRect.width <= 420 && noteRect.y + noteRect.height <= 820, noteRect);
  await panel.screenshot({ path: path.join(resultsDir, '03-note.png') });
  await panel.locator('.note-card .note-edit').click();
  await panel.locator('.inline-editor').waitFor({ state: 'visible' });
  check('note: edit opens inline editor', (await panel.locator('#editTitleInput').inputValue()) === 'Gamma 精读笔记' && (await panel.locator('.sheet-panel').count()) === 0);
  await panel.keyboard.press('Escape');
  await panel.locator('.inline-editor').waitFor({ state: 'detached' });
  await panel.mouse.move(200, 30);
  await panel.waitForTimeout(250);
  check('note: hidden after leave', (await panel.locator('.note-card').count()) === 0);

  // 5. add tags/notes to Alpha and Delta
  console.log('--- more edits');
  await panel.locator('.item', { hasText: 'Alpha 设计指南' }).locator('button[aria-label="编辑收藏"]').click();
  await panel.locator('.inline-editor').waitFor({ state: 'visible' });
  await panel.locator('#editNoteInput').fill('参考第三章的布局。');
  for (const tag of ['前端', '设计']) { await panel.locator('#tagInput').fill(tag); await panel.locator('#tagInput').press('Enter'); }
  await panel.locator('[data-action="save-edit"]').click();
  await panel.locator('.inline-editor').waitFor({ state: 'detached' });
  await panel.locator('.item', { hasText: 'Delta 笔记' }).locator('button[aria-label="编辑收藏"]').click();
  await panel.locator('.inline-editor').waitFor({ state: 'visible' });
  await panel.locator('#editNoteInput').fill('第二篇备注，稍后精读。');
  await panel.locator('#tagInput').fill('稍后读');
  await panel.locator('#tagInput').press('Enter');
  await panel.locator('[data-action="save-edit"]').click();
  await panel.locator('.inline-editor').waitFor({ state: 'detached' });
  await panel.waitForTimeout(200);
  db = await readDb();
  check('tags: DB tag counts', db.items.find(i => i.title === 'Alpha 设计指南').tags.join(',') === '前端,设计' && db.items.find(i => i.title === 'Delta 笔记').tags.join(',') === '稍后读', db.items.map(i => [i.title, i.tags]));

  // 6. search + tag filters
  console.log('--- search + tags');
  await panel.locator('#searchInput').fill('第二篇');
  await panel.waitForTimeout(200);
  check('search: note match 1 result', (await panel.locator('.item').count()) === 1 && (await panel.locator('.item .item-title').innerText()) === 'Delta 笔记', await orderTitles());
  check('search: heading + count', (await panel.locator('.list-heading').innerText()).replace(/\n/g,' ') === '筛选结果 1 / 4 条', await panel.locator('.list-heading').innerText());
  check('search: drag hint disabled', (await panel.locator('.sort-hint').innerText()).includes('清除筛选后可排序') && (await panel.locator('.item-grip').first().getAttribute('draggable')) === 'false');
  check('search: footer stats', (await panel.locator('.foot-sub').innerText()) === '可重放 1 · 已打开 0', await panel.locator('.foot-sub').innerText());
  await panel.screenshot({ path: path.join(resultsDir, '04-search.png') });
  await panel.locator('.search-clear').click();
  await panel.waitForTimeout(150);
  check('search: cleared 4 items', (await panel.locator('.item').count()) === 4 && (await panel.locator('#searchInput').inputValue()) === '');
  const chipTexts = await panel.locator('.tag-chip').allInnerTexts();
  check('tags: chips shown with counts', chipTexts.some(t => t.replace(/\s+/g,' ').trim() === '稍后读 2') && chipTexts.some(t => t.replace(/\s+/g,' ').trim() === '前端 2') && chipTexts.some(t => t.replace(/\s+/g,' ').trim() === '设计 1') && chipTexts[0].replace(/\s+/g,' ').trim() === '全部 4', chipTexts);
  check('untagged: chip is always present with count', chipTexts.some(t => t.replace(/\s+/g,' ').trim() === '无标签 1'), chipTexts);
  await panel.locator('.tag-chip--untagged').click();
  await panel.waitForTimeout(150);
  check('untagged: filter shows only untagged item, exclusive with tags', (await panel.locator('.item').count()) === 1 && (await panel.locator('.item .item-title').innerText()) === 'Epsilon 前端' && (await panel.locator('.tag-chip--untagged.is-selected').count()) === 1 && (await panel.locator('.tag-chip--all.is-selected').count()) === 0 && (await panel.locator('.tag-chip.is-selected').count()) === 1 && (await panel.locator('.sort-hint').innerText()).includes('清除筛选后可排序'), await orderTitles());
  await panel.locator('.tag-chip', { hasText: '稍后读' }).click();
  await panel.waitForTimeout(150);
  check('untagged: clicking a tag clears untagged and switches to tag filter', (await panel.locator('.tag-chip--untagged.is-selected').count()) === 0 && (await panel.locator('.tag-chip.is-selected').count()) === 1 && (await panel.locator('.item').count()) === 2, await orderTitles());
  await panel.locator('.tag-chip--untagged').click();
  await panel.waitForTimeout(150);
  check('untagged: reselecting untagged clears tag selection', (await panel.locator('.item').count()) === 1 && (await panel.locator('.tag-chip--untagged.is-selected').count()) === 1 && (await panel.locator('.tag-chip.is-selected').count()) === 1, await orderTitles());
  await panel.locator('.tag-chip--all').click();
  await panel.waitForTimeout(150);
  check('untagged: all clears untagged filter', (await panel.locator('.item').count()) === 4 && (await panel.locator('.tag-chip--all.is-selected').count()) === 1 && (await panel.locator('.tag-chip--untagged.is-selected').count()) === 0);
  await panel.locator('.tag-chip', { hasText: '稍后读' }).click();
  await panel.waitForTimeout(150);
  check('tags: 稍后读 gives 2', (await panel.locator('.item').count()) === 2 && (await orderTitles()).sort().join('|') === ['Gamma 精读笔记','Delta 笔记'].sort().join('|'), await orderTitles());
  const chipTexts2 = await panel.locator('.tag-chip').allInnerTexts();
  check('tags: dynamic counts after selection', chipTexts2.some(t => t.replace(/\s+/g,' ').trim() === '前端 1') && chipTexts2.some(t => t.replace(/\s+/g,' ').trim() === '设计 0'), chipTexts2);
  await panel.locator('.tag-chip', { hasText: '前端' }).click();
  await panel.waitForTimeout(150);
  check('tags: AND filter gives 1 gamma', (await panel.locator('.item').count()) === 1 && (await panel.locator('.item .item-title').innerText()) === 'Gamma 精读笔记', await orderTitles());
  check('tags: footer filtered stats', (await panel.locator('.foot-sub').innerText()) === '可重放 1 · 已打开 0');
  await panel.screenshot({ path: path.join(resultsDir, '05-tags.png') });
  await panel.locator('.tag-chip--all').click();
  await panel.waitForTimeout(150);
  check('tags: all clears selection', (await panel.locator('.item').count()) === 4 && (await panel.locator('.tag-chip.is-selected').count()) === 1);
  check('tags: can drag again', (await panel.locator('.sort-hint').innerText()).includes('拖动右侧手柄排序'));

  // 7. drag sorting keyboard + mouse
  console.log('--- drag sort');
  const initialOrder = await orderTitles();
  const lastRow = panel.locator('.item').last();
  const lastTitle = initialOrder[3];
  const lastGrip = lastRow.locator('.item-grip');
  await lastGrip.focus();
  await panel.keyboard.press('Alt+ArrowUp');
  await panel.waitForTimeout(350);
  let newOrder = await orderTitles();
  check('sort: keyboard alt+up moves item up one', newOrder[2] === lastTitle && newOrder[0] === initialOrder[0], { before: initialOrder, after: newOrder });
  await panel.keyboard.press('Alt+ArrowUp');
  await panel.waitForTimeout(350);
  newOrder = await orderTitles();
  check('sort: second alt+up', newOrder[1] === lastTitle, newOrder);
  // mouse drag first row to the very bottom? Drag first row's grip onto last row's lower half
  const sourceRow = panel.locator('.item').first();
  const sourceTitle = await sourceRow.locator('.item-title').innerText();
  const gridGrip = sourceRow.locator('.item-grip');
  const targetRow = panel.locator('.item').last();
  const gb = await gridGrip.boundingBox();
  const tb = await targetRow.boundingBox();
  await panel.mouse.move(gb.x + gb.width/2, gb.y + gb.height/2);
  await panel.mouse.down();
  await panel.waitForTimeout(60);
  await panel.mouse.move(gb.x + gb.width/2 - 14, gb.y + gb.height/2 - 12, { steps: 6 });
  await panel.mouse.move(tb.x + tb.width/2, tb.y + tb.height - 8, { steps: 16 });
  const dropVisible = await waitUntil(async () => (await panel.locator('.item.drop-before, .item.drop-after').count()) > 0, 1500, 50);
  await panel.mouse.up();
  await panel.waitForTimeout(450);
  const afterDrag = await orderTitles();
  check('sort: HTML5 drag shows drop indicator', dropVisible === true, dropVisible);
  check('sort: HTML5 drag moves first to end', afterDrag[afterDrag.length - 1] === sourceTitle && afterDrag.length === 4, { sourceTitle, afterDrag });
  db = await readDb();
  check('sort: DB order matches UI', db.items.map(i => i.title).join('|') === afterDrag.join('|'), { db: db.items.map(i => i.title), ui: afterDrag });
  await panel.screenshot({ path: path.join(resultsDir, '06-sorted.png') });

  // 8. open / jump
  console.log('--- open / jump');
  const alphaRow = panel.locator('.item', { hasText: 'Alpha 设计指南' });
  const tabsBeforeOpen = (await tabs()).length;
  await alphaRow.locator('.open-btn').click();
  await waitUntil(async () => (await toastText()).includes('已在新页签打开'), 3000);
  await waitUntil(async () => (await tabs()).length === tabsBeforeOpen + 1, 3000);
  list = await tabs();
  check('open: new tab created and active', list.length === tabsBeforeOpen + 1 && list.find(t => t.active)?.url === base + '/a', list.map(t => [t.url, t.active]));
  check('open: toast + dot + footer', (await toastText()).includes('已在新页签打开') && (await alphaRow.locator('.favicon.is-open').count()) === 1 && (await panel.locator('.foot-sub').innerText()) === '可重放 3 · 已打开 1', [await toastText(), await panel.locator('.foot-sub').innerText()]);
  const countAfterOpen = list.length;
  await alphaRow.locator('.open-btn').click();
  await waitUntil(async () => (await toastText()).includes('已跳转到已打开的页签'), 3000);
  await sleep(250);
  list = await tabs();
  check('open: second click jumps without new tab', list.length === countAfterOpen && list.find(t => t.active)?.url === base + '/a', { count: list.length, active: list.find(t => t.active)?.url, toast: await toastText() });

  // 9. replay (background mode default)
  console.log('--- replay');
  await panel.bringToFront();
  check('replay: button ready', (await panel.locator('.replay-btn').innerText()).includes('重放 3 个页签') && !(await panel.locator('.replay-btn').isDisabled()));
  await panel.locator('.replay-btn').click();
  await panel.locator('.sheet-panel').waitFor({ state: 'visible' });
  check('replay: sheet title + stats', (await panel.locator('.sheet-head h2').innerText()) === '重放筛选结果' && (await panel.locator('.stat-num').allInnerTexts()).join(',') === '3,1', await panel.locator('.stat-num').allInnerTexts());
  check('replay: default background switch on', (await panel.locator('.switch').getAttribute('aria-checked')) === 'true');
  await panel.screenshot({ path: path.join(resultsDir, '07-replay.png') });
  const beforeReplayTabs = await tabs();
  const activeBeforeReplay = beforeReplayTabs.find(t => t.active)?.url;
  const countBeforeReplay = beforeReplayTabs.length;
  await panel.locator('[data-action="replay-confirm"]').click();
  await waitUntil(async () => (await panel.locator('.sheet-panel').count()) === 0, 5000);
  await waitUntil(async () => (await tabs()).length === countBeforeReplay + 3, 4000);
  list = await tabs();
  check('replay: opened 3 tabs', list.length === countBeforeReplay + 3, list.length);
  const urls = list.map(t => t.url);
  check('replay: opened Delta, Epsilon, Gamma', urls.includes(base + '/d?ref=test') && urls.includes(base + '/e') && urls.includes(base + '/c#/route'), urls);
  check('replay: background keeps active tab', list.find(t => t.active)?.url === activeBeforeReplay, { activeBeforeReplay, active: list.find(t => t.active)?.url, toast: await toastText() });
  check('replay: toast', (await toastText()).includes('已打开 3 个页签'), await toastText());
  await panel.waitForTimeout(400);
  check('replay: footer all opened', (await panel.locator('.foot-sub').innerText()) === '可重放 0 · 已打开 4' && (await panel.locator('.replay-btn').innerText()).includes('全部已打开') && (await panel.locator('.replay-btn').isDisabled()), [await panel.locator('.foot-sub').innerText(), await panel.locator('.replay-btn').innerText()]);
  check('replay: no duplicate items', (await readDb()).items.length === 4);
  // filter tag 稍后读 and close one open tab -> stats update
  await panel.locator('.tag-chip', { hasText: '稍后读' }).click();
  await panel.waitForTimeout(200);
  check('replay: tag filter all open -> disabled', (await panel.locator('.replay-btn').isDisabled()) && (await panel.locator('.foot-sub').innerText()) === '可重放 0 · 已打开 2', [await panel.locator('.foot-sub').innerText(), await panel.locator('.replay-btn').innerText()]);
  list = await tabs();
  const closeTarget = list.find(t => t.url === base + '/d?ref=test');
  await panel.evaluate(async (id) => chrome.tabs.remove(id), closeTarget.id);
  await waitUntil(async () => (await panel.locator('.foot-sub').innerText()) === '可重放 1 · 已打开 1', 3000);
  check('replay: closing a tab updates stats', (await panel.locator('.foot-sub').innerText()) === '可重放 1 · 已打开 1' && (await panel.locator('.replay-btn').innerText()).includes('重放 1 个页签'), await panel.locator('.foot-sub').innerText());
  await panel.bringToFront();
  await panel.locator('.replay-btn').click();
  await panel.locator('.sheet-panel').waitFor({ state: 'visible' });
  check('replay: filtered sheet stats 1/1', (await panel.locator('.stat-num').allInnerTexts()).join(',') === '1,1', await panel.locator('.stat-num').allInnerTexts());
  await panel.locator('.switch').click();
  await waitUntil(async () => (await settingsNow())?.replayInBackground === false, 2000);
  await waitUntil(async () => (await panel.locator('.switch').getAttribute('aria-checked')) === 'false', 2000);
  check('replay: toggle background off persisted', (await settingsNow())?.replayInBackground === false && (await panel.locator('.switch').getAttribute('aria-checked')) === 'false', { settings: await settingsNow(), aria: await panel.locator('.switch').getAttribute('aria-checked') });
  await panel.locator('[data-action="replay-confirm"]').click();
  await waitUntil(async () => (await panel.locator('.sheet-panel').count()) === 0, 5000);
  await waitUntil(async () => (await toastText()).includes('跳过 1 个已打开的'), 3000);
  list = await tabs();
  check('replay: foreground activates new tab', list.find(t => t.active)?.url === base + '/d?ref=test', { active: list.find(t => t.active)?.url, toast: await toastText() });
  check('replay: filtered toast opened/skipped', (await toastText()).includes('已打开 1 个页签') && (await toastText()).includes('跳过 1 个已打开的'), await toastText());
  await panel.bringToFront();
  await panel.locator('.tag-chip--all').click();
  await panel.waitForTimeout(150);

  // 10. collect all with pinned protection + undo
  console.log('--- collect all + undo');
  const resAll = await panel.evaluate(async ({ winId }) => await chrome.runtime.sendMessage({ type:'collect', scope:'all', windowId: winId }), { winId });
  check('all: result counts (active panel tab kept, no new tab needed)', resAll && resAll.ok && resAll.added === 1 && resAll.existing === 4 && resAll.closed === 5 && resAll.skippedPinned === 1 && resAll.skippedActive === 1 && resAll.skippedUnsupported === 0 && resAll.openedNewTab === false && resAll.closedTabs.length === 5 && resAll.closedTabs.some(t => t.windowId === winId), resAll);
  await waitUntil(async () => (await panel.locator('.item').count()) === 5, 4000);
  check('all: toast with undo + keep-active notice', (await toastText()).includes('已收纳 5 个页签') && (await toastText()).includes('新增 1') && (await toastText()).includes('已存在 4') && (await toastText()).includes('跳过 1 个固定页签') && (await toastText()).includes('保留当前页面') && (await panel.locator('.toast-action').innerText()) === '撤销关闭', await toastText());
  list = await tabs();
  check('all: remaining tabs kept, rightmost (panel) focused, no extra new tab', list.length === 2 && list.some(t => t.pinned && t.url === base + '/pinned') && list.some(t => t.url === panel.url()) && list.find(t => t.active)?.url === panel.url(), list.map(t => [t.url, t.pinned, t.active]));
  check('all: new Beta item in library', (await orderTitles())[0] === 'Beta 待读' && (await panel.locator('.item').count()) === 5 && (await readDb()).items.length === 5, await orderTitles());
  check('all: footer stats', (await panel.locator('.foot-sub').innerText()) === '可重放 5 · 已打开 0', await panel.locator('.foot-sub').innerText());
  await panel.screenshot({ path: path.join(resultsDir, '08-collectall.png') });
  await panel.locator('.toast-action').click();
  await waitUntil(async () => (await toastText()).includes('已重新打开 5 个页签'), 5000);
  const expectedUndo = ['/a','/b','/c#/route','/d?ref=test','/e'];
  await waitUntil(async () => {
    list = await tabs();
    return expectedUndo.every(suffix => list.some(t => t.url === base + suffix));
  }, 5000);
  check('undo: 5 tabs restored', (await toastText()).includes('已重新打开 5 个页签') && expectedUndo.every(suffix => list.some(t => t.url === base + suffix)), { toast: await toastText(), urls: list.map(t => t.url) });
  check('undo: library unchanged', (await readDb()).items.length === 5);

  // 11. settings: skip pinned off, layout vertical, menu exists
  console.log('--- settings');
  await panel.bringToFront();
  await panel.locator('button[aria-label="设置"]').click();
  await panel.locator('.sheet-panel').waitFor({ state: 'visible' });
  check('settings: sheet title + contents', (await panel.locator('.sheet-head h2').innerText()) === '设置' && (await panel.locator('.sheet-body').innerText()).includes('存储目录') && (await panel.locator('.sheet-body').innerText()).includes('数据与隐私'));
  const skipSwitch = panel.locator('button[role="switch"][aria-label="收纳时跳过固定页签"]');
  check('settings: skip pinned initially on', (await skipSwitch.getAttribute('aria-checked')) === 'true');
  await skipSwitch.click();
  await waitUntil(async () => (await settingsNow())?.skipPinned === false, 2000);
  await waitUntil(async () => (await skipSwitch.getAttribute('aria-checked')) === 'false', 2000);
  check('settings: skip pinned persisted off', (await skipSwitch.getAttribute('aria-checked')) === 'false' && (await settingsNow())?.skipPinned === false, { settings: await settingsNow(), aria: await skipSwitch.getAttribute('aria-checked') });
  await bg.evaluate(() => {
    globalThis.__iwrMenuCalls = [];
    const original = chrome.contextMenus.create.bind(chrome.contextMenus);
    chrome.contextMenus.create = (props, callback) => { globalThis.__iwrMenuCalls.push(props); return original(props, callback); };
  });
  await panel.locator('.seg-settings button', { hasText: '侧边' }).click();
  await waitUntil(async () => (await settingsNow())?.layout === 'vertical', 2000);
  await waitUntil(async () => (await toastText()).includes('已切换为垂直标签栏'), 2500);
  check('settings: layout persisted vertical + toast', (await settingsNow())?.layout === 'vertical' && (await panel.locator('.seg-settings button', { hasText: '侧边' }).getAttribute('aria-pressed')) === 'true' && (await toastText()).includes('右键菜单改用「上方 / 下方」'), await toastText());
  await sleep(500);
  const menuProbe = await bg.evaluate(async () => await new Promise(resolve => { chrome.contextMenus.update('iwr-collect-after', {}, () => resolve(chrome.runtime.lastError ? chrome.runtime.lastError.message : 'exists')); }));
  check('settings: context menu exists after rebuild', menuProbe === 'exists', menuProbe);
  const verticalMenuCalls = await bg.evaluate(() => globalThis.__iwrMenuCalls.map(p => ({ id: p.id, title: p.title, contexts: p.contexts, type: p.type })));
  check('settings: vertical menu labels rebuilt', verticalMenuCalls.some(c => c.title === '收纳下方全部页签') && verticalMenuCalls.some(c => c.title === '收纳上方全部页签') && verticalMenuCalls.some(c => c.title === '收纳本窗口全部页签') && verticalMenuCalls.some(c => c.title === '收藏此页签（不关闭）'), verticalMenuCalls);
  check('settings: all menu items use the tab context', verticalMenuCalls.length >= 5 && verticalMenuCalls.every(c => Array.isArray(c.contexts) && c.contexts.length === 1 && c.contexts[0] === 'tab'), verticalMenuCalls);
  await bg.evaluate(() => { globalThis.__iwrMenuCalls = []; });
  await panel.locator('.seg-settings button', { hasText: '顶部' }).click();
  await waitUntil(async () => (await settingsNow())?.layout === 'horizontal', 2000);
  await waitUntil(async () => (await toastText()).includes('已切换为顶部标签栏'), 2500);
  await sleep(500);
  const horizontalMenuCalls = await bg.evaluate(() => globalThis.__iwrMenuCalls.map(p => ({ title: p.title, contexts: p.contexts })));
  check('settings: horizontal menu labels rebuilt', horizontalMenuCalls.some(c => c.title === '收纳右侧全部页签') && horizontalMenuCalls.some(c => c.title === '收纳左侧全部页签') && horizontalMenuCalls.some(c => c.title === '收纳本窗口全部页签'), horizontalMenuCalls);
  check('settings: horizontal layout persisted + toast', (await settingsNow())?.layout === 'horizontal' && (await toastText()).includes('右键菜单改用「左侧 / 右侧」'), { settings: await settingsNow(), toast: await toastText() });
  await panel.screenshot({ path: path.join(resultsDir, '09-settings.png') });
  await panel.locator('.sheet-foot .btn-primary').click();
  await panel.locator('.sheet-panel').waitFor({ state: 'detached' });
  // collect all again with skip pinned off
  const resAll2 = await panel.evaluate(async ({ winId }) => await chrome.runtime.sendMessage({ type:'collect', scope:'all', windowId: winId }), { winId });
  check('all(no skip): result counts (pinned collected, active panel kept)', resAll2 && resAll2.ok && resAll2.added === 1 && resAll2.existing === 5 && resAll2.closed === 6 && resAll2.skippedPinned === 0 && resAll2.skippedActive === 1 && resAll2.skippedUnsupported === 0 && resAll2.openedNewTab === false && resAll2.closedTabs.some(t => t.pinned && t.url === base + '/pinned'), resAll2);
  await waitUntil(async () => (await panel.locator('.item').count()) === 6, 4000);
  list = await tabs();
  check('all(no skip): only the kept active panel tab remains, no new tab created', list.length === 1 && list[0].url === panel.url() && list[0].active === true, list.map(t => [t.url, t.pinned, t.active]));
  check('all(no skip): pinned item added + keep-active notice', (await orderTitles())[0] === 'Pinned 收件箱' && (await readDb()).items.length === 6 && (await toastText()).includes('保留当前页面'), { titles: await orderTitles(), toast: await toastText(), count: await panel.locator('.item').count() });
  await panel.locator('.toast-action').click();
  await waitUntil(async () => (await toastText()).includes('已重新打开 6 个页签'), 6000);
  await waitUntil(async () => {
    list = await tabs();
    return list.length === 7 && list.some(t => t.url === base + '/pinned' && t.pinned) && list.every(t => t.url);
  }, 6000);
  check('undo: pinned restored as pinned', (await toastText()).includes('已重新打开 6 个页签') && list.some(t => t.url === base + '/pinned' && t.pinned) && list.length === 7, { toast: await toastText(), tabs: list.map(t => [t.url, t.pinned]) });

  // 12. OPFS mirror integration: inject a real directory handle into IDB and reload
  console.log('--- mirror via OPFS');
  const opfsState = await panel.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('mirror-test', { create: true });
    let perm = 'n/a';
    try { perm = await dir.queryPermission({ mode: 'readwrite' }); } catch (e) { perm = 'ERR:' + e.message; }
    const db = await new Promise((res, rej) => { const r = indexedDB.open('i-will-read'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    await new Promise((res, rej) => {
      const t = db.transaction('kv', 'readwrite');
      t.objectStore('kv').put(dir, 'directoryHandle');
      t.objectStore('kv').put('mirror-test', 'mirrorFolderName');
      t.oncomplete = () => res();
      t.onerror = () => rej(t.error);
    });
    return { perm };
  });
  console.log('OPFS_PERM', JSON.stringify(opfsState));
  await panel.reload();
  await panel.bringToFront();
  await panel.waitForTimeout(1200);
  const synced = await waitUntil(async () => (await panel.locator('.item').count()) === 6 && (await panel.locator('.dir-status').innerText()) === '已同步', 7000, 150);
  check('mirror: auto flush after reload, status synced', synced === true && (await panel.locator('.dir-text').innerText()).includes('mirror-test'), { status: await panel.locator('.dir-status').innerText().catch(() => ''), dir: await panel.locator('.dir-text').innerText().catch(() => '') });
  const mirrorRead = async () => panel.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('mirror-test');
    const readText = async (name) => { try { return await (await (await dir.getFileHandle(name)).getFile()).text(); } catch { return null; } };
    let iconFiles = [];
    try { const iconsDir = await dir.getDirectoryHandle('icons'); for await (const name of iconsDir.keys()) iconFiles.push(name); } catch {}
    return { main: await readText('bookmarks.json'), backup: await readText('bookmarks.backup.json'), iconFiles: iconFiles.sort() };
  });
  let mirrorData = await mirrorRead();
  let mainJson = mirrorData.main ? JSON.parse(mirrorData.main) : null;
  db = await readDb();
  check('mirror: bookmarks.json written with 6 items', mainJson && mainJson.schema === 1 && mainJson.app === 'i-will-read' && mainJson.items.length === 6, mainJson && mainJson.items && mainJson.items.length);
  check('mirror: JSON order matches DB', mainJson && mainJson.items.map(i => i.title).join('|') === db.items.map(i => i.title).join('|'), { json: mainJson && mainJson.items.map(i => i.title), db: db.items.map(i => i.title) });
  const iconCountDb = db.items.filter(i => i.iconId).length;
  check('mirror: icon files written', iconCountDb > 0 && mirrorData.iconFiles.length === iconCountDb && mirrorData.iconFiles.every(n => n.endsWith('.png')), { iconCountDb, files: mirrorData.iconFiles });
  check('mirror: icon paths refer to existing files', mainJson && mainJson.items.every(i => (i.icon ? mirrorData.iconFiles.includes(i.icon.replace('icons/','')) : true)), mainJson && mainJson.items.map(i => i.icon));
  check('mirror: pending reset to 0', db.pending === 0, db.pending);
  check('mirror: no backup on first write', mirrorData.backup === null, mirrorData.backup && mirrorData.backup.slice(0, 40));
  await panel.screenshot({ path: path.join(resultsDir, '10-mirror.png') });
  // Edit via UI and wait for mirror update + backup
  console.log('--- mirror update after edit');
  const alphaAfter = panel.locator('.item', { hasText: 'Alpha 设计指南' });
  await alphaAfter.locator('button[aria-label="编辑收藏"]').click();
  await panel.locator('.inline-editor').waitFor({ state: 'visible' });
  await panel.locator('#editNoteInput').fill('同步后的新备注：mirror-check-42');
  await panel.locator('[data-action="save-edit"]').click();
  await panel.locator('.inline-editor').waitFor({ state: 'detached' });
  const mirroredEdit = await waitUntil(async () => {
    const data = await mirrorRead();
    if (!data.main) return null;
    try { const j = JSON.parse(data.main); const alpha = j.items.find(i => i.title === 'Alpha 设计指南'); return alpha && alpha.note === '同步后的新备注：mirror-check-42' ? data : null; } catch { return null; }
  }, 6000, 150);
  check('mirror: edit synced to directory', !!mirroredEdit, mirroredEdit);
  check('mirror: backup written on second sync', mirroredEdit && mirroredEdit.backup && mirroredEdit.backup.includes('mirror-test') === false && JSON.parse(mirroredEdit.backup).items.length === 6, mirroredEdit && mirroredEdit.backup && mirroredEdit.backup.slice(0, 60));
  const alphaNoteInBackup = mirroredEdit && mirroredEdit.backup ? JSON.parse(mirroredEdit.backup).items.find(i => i.title === 'Alpha 设计指南')?.note : undefined;
  check('mirror: backup holds previous content', alphaNoteInBackup === '参考第三章的布局。', alphaNoteInBackup);
  await waitUntil(async () => (await panel.locator('.dir-status').innerText()) === '已同步', 3000);
  check('mirror: status returns to synced', (await panel.locator('.dir-status').innerText()) === '已同步', await panel.locator('.dir-status').innerText());
  // Simulate closing/reopening the side panel: Chrome resets File System Access
  // permission on a new document. The panel should ask automatically and sync
  // any pending mirror changes.
  await panel.evaluate(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open('i-will-read'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    await new Promise((res, rej) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(1, 'mirrorPending'); t.oncomplete = () => res(); t.onerror = () => rej(t.error); });
  });
  const reopen = await context.newPage();
  await reopen.addInitScript(() => {
    Object.defineProperty(FileSystemDirectoryHandle.prototype, 'queryPermission', {
      configurable: true,
      value: async function () { return window.__iwrGranted ? 'granted' : 'prompt'; }
    });
    Object.defineProperty(FileSystemDirectoryHandle.prototype, 'requestPermission', {
      configurable: true,
      value: async function () {
        await new Promise((resolve) => setTimeout(resolve, 400));
        window.__iwrGranted = true;
        window.__iwrReopenPermissionRequested = (window.__iwrReopenPermissionRequested || 0) + 1;
        return 'granted';
      }
    });
  });
  await reopen.goto(panel.url());
  const duringReopen = await waitUntil(async () => {
    const status = await reopen.locator('.dir-status').innerText().catch(() => '');
    return status === '点击进行同步' ? status : null;
  }, 2000, 20);
  const reconnected = await waitUntil(async () => {
    const status = await reopen.locator('.dir-status').innerText().catch(() => '');
    return status === '已同步' ? status : null;
  }, 7000, 150);
  const pendingAfterReopen = await reopen.evaluate(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open('i-will-read'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    return await new Promise((res, rej) => { const r = db.transaction('kv', 'readonly').objectStore('kv').get('mirrorPending'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  });
  check('mirror: reopening panel auto-requests permission and syncs pending changes', duringReopen === '点击进行同步' && reconnected === '已同步' && (await reopen.evaluate(() => window.__iwrReopenPermissionRequested || 0)) >= 1 && pendingAfterReopen === 0, { during: duringReopen, after: await reopen.locator('.dir-status').innerText().catch(() => ''), requested: await reopen.evaluate(() => window.__iwrReopenPermissionRequested || 0), pending: pendingAfterReopen });
  // Simulate closing the panel: pending changes should flush automatically on pagehide.
  const beforeHide = await reopen.evaluate(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open('i-will-read'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const readKv = (key) => new Promise((res, rej) => { const r = db.transaction('kv', 'readonly').objectStore('kv').get(key); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const lastSyncedAt = await readKv('mirrorLastSyncedAt');
    await new Promise((res, rej) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(1, 'mirrorPending'); t.oncomplete = () => res(); t.onerror = () => rej(t.error); });
    return { lastSyncedAt };
  });
  await reopen.waitForTimeout(80);
  await reopen.evaluate(() => { window.dispatchEvent(new Event('pagehide')); });
  const flushedOnHide = await waitUntil(async () => {
    return await reopen.evaluate(async ({ previous }) => {
      const db = await new Promise((res, rej) => { const r = indexedDB.open('i-will-read'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      const readKv = (key) => new Promise((res, rej) => { const r = db.transaction('kv', 'readonly').objectStore('kv').get(key); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      const pending = await readKv('mirrorPending');
      const lastSyncedAt = await readKv('mirrorLastSyncedAt');
      return pending === 0 && lastSyncedAt > previous ? { pending, lastSyncedAt } : null;
    }, { previous: beforeHide.lastSyncedAt });
  }, 4000, 100);
  check('mirror: closing the panel flushes pending changes automatically', !!flushedOnHide, { beforeHide, flushedOnHide });
  await reopen.close();
  await panel.bringToFront();

  // 13. narrow layout & accessibility quick checks
  console.log('--- layout / cleanup');
  await panel.setViewportSize({ width: 320, height: 700 });
  await panel.waitForTimeout(250);
  const overflow320 = await panel.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, btn: (() => { const b = document.querySelector('.replay-btn'); const r = b.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; })() }));
  check('layout: no horizontal overflow at 320', overflow320.sw <= overflow320.iw && overflow320.btn[0] >= 0 && overflow320.btn[0] + overflow320.btn[2] <= 320, overflow320);
  await panel.screenshot({ path: path.join(resultsDir, '11-narrow.png') });
  await panel.setViewportSize({ width: 420, height: 820 });
  await panel.waitForTimeout(300);
  await panel.locator('#searchInput').focus();
  await panel.keyboard.press('/');
  await panel.locator('#searchInput').fill('gamma');
  await panel.waitForTimeout(200);
  check('search: title match gamma', (await panel.locator('.item').count()) === 1 && (await panel.locator('.item-title').innerText()) === 'Gamma 精读笔记');
  await panel.locator('#searchInput').press('Escape');
  await panel.waitForTimeout(200);
  check('search: Escape clears query', (await panel.locator('#searchInput').inputValue()) === '' && (await panel.locator('.item').count()) === 6);
  await panel.locator('#searchInput').press('Escape');
  await panel.waitForTimeout(250);
  check('search: second Escape blurs search', await panel.evaluate(() => document.activeElement === document.body || document.activeElement === null || document.activeElement.id !== 'searchInput'), await panel.evaluate(() => document.activeElement && (document.activeElement.id || document.activeElement.tagName)));
  await panel.keyboard.press('/');
  await panel.waitForTimeout(150);
  check('shortcut: slash focuses search', await panel.evaluate(() => document.activeElement && document.activeElement.id === 'searchInput'), await panel.evaluate(() => document.activeElement && (document.activeElement.id || document.activeElement.tagName)));
  await panel.locator('#searchInput').blur();

  // final screenshot of library
  await panel.mouse.move(200, 30);
  await panel.waitForTimeout(250);
  await panel.screenshot({ path: path.join(resultsDir, '12-final.png') });

  // 14. mirror icon cleanup with backup rotation
  console.log('--- mirror icon cleanup');
  const beforeCleanup = await readDb();
  const victim = beforeCleanup.items.find((item) => item.iconId);
  check('mirror cleanup setup: an item with an icon exists', !!victim, beforeCleanup.items.map((i) => [i.title, i.iconId]));
  if (victim) {
    const victimFile = victim.iconId + '.png';
    const victimRow = panel.locator('.item', { hasText: victim.title });
    await victimRow.locator('.tool-delete').click();
    await panel.waitForTimeout(150);
    await victimRow.locator('.tool-delete').click();
    await waitUntil(async () => (await panel.locator('.item').count()) === 5, 4000);
    const afterDelete = await waitUntil(async () => {
      const data = await mirrorRead();
      if (!data.main || !data.backup) return null;
      try {
        const mainJson = JSON.parse(data.main);
        const backupJson = JSON.parse(data.backup);
        const inMain = mainJson.items.some((i) => i.title === victim.title);
        const inBackup = backupJson.items.some((i) => i.title === victim.title);
        return !inMain && inBackup && data.iconFiles.includes(victimFile) ? { data } : null;
      } catch {
        return null;
      }
    }, 6000, 150);
    check('mirror: old icon is kept while the fresh backup still references it', !!afterDelete, { iconFiles: afterDelete && afterDelete.data.iconFiles, victimFile });

    // Trigger one more sync so the backup rotates to the post-delete state.
    const firstRow = panel.locator('.item').first();
    const firstTitle = await firstRow.locator('.item-title').innerText();
    await firstRow.locator('button[aria-label="编辑收藏"]').click();
    await panel.locator('.inline-editor').waitFor({ state: 'visible' });
    await panel.locator('#editNoteInput').fill('mirror icon cleanup ' + Date.now());
    await panel.locator('[data-action="save-edit"]').click();
    await panel.locator('.inline-editor').waitFor({ state: 'detached' });
    const afterRotate = await waitUntil(async () => {
      const data = await mirrorRead();
      if (!data.main || !data.backup) return null;
      try {
        const latest = JSON.parse(data.main);
        const backup = JSON.parse(data.backup);
        if (latest.items.some((i) => i.title === victim.title) || backup.items.some((i) => i.title === victim.title)) return null;
        const referenced = new Set();
        for (const item of [...latest.items, ...backup.items]) {
          if (typeof item.icon === 'string' && item.icon.startsWith('icons/')) referenced.add(item.icon.slice('icons/'.length));
        }
        return !data.iconFiles.includes(victimFile) && data.iconFiles.every((f) => referenced.has(f)) ? { data, firstTitle } : null;
      } catch {
        return null;
      }
    }, 8000, 150);
    check('mirror: unreferenced icon is deleted after backup rotation; only referenced icons remain', !!afterRotate, { victimFile, result: afterRotate && afterRotate.data.iconFiles });
  }

  console.log('PAGE_ERRORS', JSON.stringify(pageErrors));
  console.log('CHECKS', checks.length, 'FAILURES', failures);
  const failed = checks.filter(c => !c.pass);
  if (failed.length) console.log('FAILED_LIST', JSON.stringify(failed, null, 1).slice(0, 4000));
  await context.close();
  server.close();
  process.exit(failures ? 1 : 0);
}
main().catch(e => { console.error('FATAL', e); process.exit(2); });
