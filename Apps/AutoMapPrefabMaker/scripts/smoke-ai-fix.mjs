import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { _electron as electron } from 'playwright';
import { tsImport } from 'tsx/esm/api';

// "AI에게 고쳐 달라고 하기": a result with missed checks can be sent back to the AI with the concrete problems.
// AI calls are mocked in the main process; no paid AI is used.
const { createDemoMap, DEFAULT_SETTINGS, parseProjectFile, validateMap } = await tsImport('../src/shared/map.ts', import.meta.url);
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
const TAG = '[BAEKHO FIX REQUEST]';
const output = resolve('.local/ai-fix-smoke'), userData = resolve(output, `user-${Date.now()}`);
await mkdir(output, { recursive: true }); await mkdir(userData, { recursive: true });
const brief = '문을 지나 적의 압박을 확인하고 회피하며 전투하는 오래된 관측소';
const base = createDemoMap();
const fixture = (method) => parseProjectFile({ formatVersion: 1, map: base, settings: { ...DEFAULT_SETTINGS, generationMethod: method, conceptMode: 'manual', prompt: brief, connectionWidth: 2, connectionCount: base.connections.length }, bindings: [] });
const paths = {};
for (const method of ['direct', 'image']) { paths[method] = resolve(output, `${method}.baekho.json`); await writeFile(paths[method], JSON.stringify(fixture(method))); }
const good = structuredClone(base); good.name = '고친 맵'; good.rows[5] = good.rows[5].slice(0, 3) + '#' + good.rows[5].slice(4);
const other = structuredClone(base); other.name = '다른 후보'; other.rows[6] = other.rows[6].slice(0, 3) + '#' + other.rows[6].slice(4);
// One requested external door is missing: the result opens with the problem listed.
const broken = structuredClone(good); broken.name = '문이 모자란 맵'; broken.connections = broken.connections.slice(1);
const normal = map => parseProjectFile({ formatVersion: 1, map, settings: DEFAULT_SETTINGS, bindings: [] }).map;
for (const map of [good, other]) assert.deepEqual(validateMap(map).filter(issue => issue.severity === 'error'), []);

const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE; delete env.OPENAI_API_KEY; delete env.BAEKHO_DEV_URL;
const app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`], env });
const errors = [];
let page;
try {
  page = await app.firstWindow(); page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  await app.evaluate(({ app, BrowserWindow, ipcMain, dialog }, data) => {
    app.setPath('userData', data.userData);
    BrowserWindow.getAllWindows()[0].setBounds({ width: 1450, height: 1050 });
    const state = globalThis.aiFixSmoke = { png: data.png, queue: [], calls: [] };
    for (const channel of ['codex-status', 'generate-concept', 'generate-image', 'extract-layout', 'generate-layout', 'cancel-generation']) ipcMain.removeHandler(`baekho:${channel}`);
    ipcMain.handle('baekho:codex-status', () => ({ state: 'ready', message: 'Smoke mock: no paid AI calls', models: [] }));
    ipcMain.handle('baekho:generate-concept', () => { throw new Error('concept AI must not run for a manual concept'); });
    ipcMain.handle('baekho:generate-image', async (_event, settings, region, _catalog, context) => { state.calls.push({ kind: 'image', settings, region, context }); return state.png; });
    ipcMain.handle('baekho:extract-layout', async (_event, settings, image, region) => { state.calls.push({ kind: 'extract', settings, image, region }); return state.queue.shift(); });
    ipcMain.handle('baekho:generate-layout', async (_event, settings, region, _catalog, context) => { state.calls.push({ kind: 'layout', settings, region, context }); return state.queue.shift(); });
    ipcMain.handle('baekho:cancel-generation', () => { state.calls.push({ kind: 'cancel' }); });
    dialog.showMessageBoxSync = () => 1;
  }, { userData, png: PNG });
  await page.reload(); await page.locator('#preview canvas').waitFor();
  await page.waitForFunction(() => document.querySelector('[data-action="codex"]')?.textContent?.includes('연결됨'));
  const action = name => page.locator(`[data-action="${name}"]`);
  const idle = () => page.waitForFunction(() => !document.querySelector('[data-action="generate"]')?.disabled);
  const status = () => page.locator('#status').innerText();
  const queue = maps => app.evaluate((_electron, maps) => Object.assign(globalThis.aiFixSmoke, { queue: maps, calls: [] }), maps);
  const calls = () => app.evaluate(() => globalThis.aiFixSmoke.calls);
  const withoutPrompt = settings => ({ ...settings, prompt: '' });
  const open = async filePath => {
    await app.evaluate(({ dialog }, filePath) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] }); }, filePath);
    await action('open').click();
    if (await page.locator('#discard-dialog[open]').isVisible()) await page.locator('#discard-dialog button[value="discard"]').click();
    await idle(); await page.waitForFunction(() => document.querySelector('#status')?.textContent?.includes('프로젝트를 열었습니다'));
  };
  let saveIndex = 0;
  const savedMap = async label => {
    const filePath = resolve(output, `${String(++saveIndex).padStart(2, '0')}-${label}.baekho.json`);
    await page.locator('[data-view="3d"]').click();
    await app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, filePath);
    await action('save').click(); await idle();
    return JSON.parse(await readFile(filePath, 'utf8')).map;
  };

  for (const method of ['direct', 'image']) {
    console.log(`ai-fix smoke: current map (${method})`);
    await open(paths[method]);
    assert.equal(await page.locator('[data-fix-request]').count(), 0, 'No fix action before a result with problems');
    await queue([broken]); await action('generate').click(); await idle();
    assert.match(await status(), /통과하지 못했지만 버리지 않고 열었습니다/);
    const first = await calls();
    assert.deepEqual(first.map(call => call.kind), method === 'direct' ? ['layout'] : ['image', 'extract']);
    assert.ok(!first[0].settings.prompt.includes(TAG));
    const fixBox = page.locator('[data-fix-request]');
    assert.match(await fixBox.innerText(), /연결문 수가 요청한/);
    assert.equal(await action('ai-fix').isVisible(), true);
    await page.screenshot({ path: resolve(output, `${method}-fix-offered.png`) });
    assert.deepEqual(await savedMap(`${method}-broken`), normal(broken));

    await queue([good]); await action('ai-fix').click(); await idle();
    const fixCalls = await calls();
    assert.deepEqual(fixCalls.map(call => call.kind), method === 'direct' ? ['layout'] : ['image', 'extract'], 'The fix re-runs the same generation path');
    const request = fixCalls[0].settings;
    assert.ok(request.prompt.startsWith(brief)); assert.ok(request.prompt.includes(TAG)); assert.match(request.prompt, /연결문 수가 요청한/);
    assert.ok(request.prompt.length <= 6000);
    assert.deepEqual(withoutPrompt(request), withoutPrompt(first[0].settings), 'Everything except the appended fix request stays the same');
    if (method === 'image') { assert.deepEqual(fixCalls[1].settings, request); assert.equal(fixCalls[1].image, PNG); }
    assert.match(await status(), /AI가 고친 맵을 열었습니다/);
    assert.equal(await page.locator('[data-fix-request]').count(), 0, 'A result that passes has nothing left to fix');
    assert.deepEqual(await savedMap(`${method}-fixed`), normal(good));
    await action('undo').click();
    assert.deepEqual(await savedMap(`${method}-undo`), normal(broken), 'Undo returns to the map before the fix');
  }

  console.log('ai-fix smoke: candidate with problems');
  await open(paths.direct);
  await page.evaluate(() => document.querySelectorAll('details.ui-advanced').forEach(d => { d.open = true; }));
  await page.locator('#variantCount').selectOption('2');
  await queue([broken, other]); await action('generate-variants').click(); await idle();
  await page.locator('[data-view="variants"]').click();
  const cards = page.locator('[data-variant-card]');
  assert.match(await cards.nth(0).innerText(), /고쳐야 함/); assert.doesNotMatch(await cards.nth(1).innerText(), /고쳐야 함/);
  const ids = await cards.evaluateAll(items => items.map(item => item.dataset.variantCard));
  const batch = await calls();
  await cards.nth(1).locator('.variant-cover').click();
  assert.equal(await page.locator('[data-v-action="fix"]').count(), 0, 'A candidate without problems has no fix action');
  await cards.nth(0).locator('.variant-cover').click();
  await page.screenshot({ path: resolve(output, 'candidate-fix-offered.png') });
  await queue([good]); await page.locator('[data-v-action="fix"]').click(); await idle();
  const candidateFix = await calls();
  assert.deepEqual(candidateFix.map(call => call.kind), ['layout']);
  assert.ok(candidateFix[0].settings.prompt.includes(TAG)); assert.match(candidateFix[0].settings.prompt, /연결문 수가 요청한/);
  assert.deepEqual(withoutPrompt(candidateFix[0].settings), withoutPrompt(batch[0].settings));
  assert.deepEqual(candidateFix[0].context, batch[0].context);
  assert.deepEqual(await cards.evaluateAll(items => items.map(item => item.dataset.variantCard)), ids, 'The fixed result replaces that candidate in place');
  assert.doesNotMatch(await cards.nth(0).innerText(), /고쳐야 함/);
  assert.equal(await page.locator('[data-v-action="fix"]').count(), 0);
  assert.match(await status(), /AI가 고쳤습니다/);
  assert.deepEqual(errors, []);
  console.log(`PASS ai-fix smoke: current map (direct and image) and candidate fixes send the failed checks, replace the result and keep undo. No paid AI calls. ${output}`);
} catch (error) {
  await page?.screenshot({ path: resolve(output, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  await app.evaluate(({ BrowserWindow, dialog }) => { dialog.showMessageBoxSync = () => 1; BrowserWindow.getAllWindows().forEach(window => window.destroy()); }).catch(() => {});
  await app.close();
}
