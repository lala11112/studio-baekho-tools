import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultCreation } from '../shared/graphics-creation';

test('free order: blocked steps explain themselves, a used model goes straight to Unity, rename/style/stale cards stay explicit', { timeout: 90000 }, async () => {
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const { build } = await import('esbuild'), { _electron: electron } = await import('playwright');
  const { default: binary } = await import('electron');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'graphics-free-order-'));
  const object = { id: 'crate', name: '나무 상자', kind: 'prop', createdAt: '', selectedTasks: [], instruction: '', settings: {}, references: [], accepted: {} as Record<string, string>, creation: defaultCreation('prop') };
  const version = (id: string, role: string) => ({ id, objectId: 'crate', role, slot: 'main', label: id, files: [], createdAt: '2026-11-01', sourceVersionIds: [], provenance: { type: 'import' }, warnings: [] });
  const initial = { schemaVersion: 1, id: 'ws', projectId: 'p', revision: 0, objects: [object], versions: [version('design-a', 'design'), version('design-b', 'design'), { ...version('model-a', 'model'), files: [{ path: 'model-a.glb', kind: 'model', bytes: 10, sha256: 'a'.repeat(64) }] }], tasks: [] as any[], deliveries: [] };
  const entry = `import React from 'react';import{createRoot}from'react-dom/client';import{GraphicsStudio}from${JSON.stringify(path.resolve('src/GraphicsStudio.tsx'))};import${JSON.stringify(path.resolve('src/style.css'))};
    window.actions=[];window.fixture=${JSON.stringify(initial)};window.desktop={assetUrl:()=>'',call:async()=>{throw Error('Unexpected desktop call')}};
    const project={schemaVersion:1,id:'p',name:'Free order',style:'',height:1,unityPath:'',unityFolder:'',createdAt:'',updatedAt:'',revision:0,assets:[],parts:[],jobs:[],assemblies:[],builds:[],demo:false};
    const root=createRoot(document.getElementById('root'));window.renderFixture=()=>root.render(<GraphicsStudio project={project} workspace={structuredClone(window.fixture)} busy={false} onAction={async action=>{window.actions.push(action);if(action.kind==='update-object')Object.assign(window.fixture.objects[0],action.patch);if(action.kind==='set-style-guide')window.fixture.styleGuide=action.styleGuide??undefined;window.renderFixture();return window.fixture;}}/>);window.renderFixture();`;
  await build({ stdin: { contents: entry, loader: 'tsx', resolveDir: process.cwd() }, bundle: true, format: 'iife', outfile: path.join(root, 'ui.js'), jsx: 'automatic', logLevel: 'silent' });
  fs.writeFileSync(path.join(root, 'index.html'), '<html lang="ko"><head><meta charset="UTF-8"><link rel="stylesheet" href="ui.css"></head><body style="margin:0"><div id="root" class="app-body" style="height:100vh"></div><script src="ui.js"></script></body></html>');
  fs.writeFileSync(path.join(root, 'main.cjs'), `const{app,BrowserWindow}=require('electron');app.setPath('userData',${JSON.stringify(path.join(root, 'profile'))});app.whenReady().then(()=>{const w=new BrowserWindow({show:false,width:1440,height:900,webPreferences:{sandbox:true,contextIsolation:true}});w.loadFile(${JSON.stringify(path.join(root, 'index.html'))});});`);
  const app = await electron.launch({ executablePath: binary as unknown as string, args: [path.join(root, 'main.cjs')] });
  try {
    const page = await app.firstWindow(), errors: string[] = []; page.on('pageerror', e => errors.push(e.message)); page.setDefaultTimeout(8000);
    const stages = page.getByRole('navigation', { name: '제작 단계', exact: true });
    const step = (name: string) => stages.getByRole('button', { name, exact: true });
    await page.getByTestId('graphics-object-crate').click();

    // Nothing in use: every step is clickable; 리깅 says what it needs, in words, with one fix as the primary button.
    assert.equal(await stages.getByRole('button').count(), 7);
    await step('5 리깅').click();
    await page.waitForFunction(() => document.querySelector('.gs-creation-stages [aria-current="step"]')?.getAttribute('aria-label') === '5 리깅');
    assert.match(await page.getByTestId('graphics-stage-gate').innerText(), /리깅하려면 모델이 필요해요/);
    assert.equal(await page.getByTestId('graphics-guide-primary').innerText(), '모델 단계로');
    // Tabs stay clean (number + name); the state word is only in the accessible description.
    assert.equal((await step('5 리깅').innerText()).replace(/\s+/g, ' ').trim(), '5 리깅');
    assert.match(await step('5 리깅').getAttribute('aria-description') ?? '', /모델 필요/);
    assert.match(await step('6 애니메이션').getAttribute('aria-description') ?? '', /리그 필요/);
    assert.match(await page.getByTestId('graphics-step-next').innerText(), /건너뛰기/);
    await page.getByTestId('graphics-guide-primary').click();
    await page.waitForFunction(() => document.querySelector('.gs-creation-stages [aria-current="step"]')?.getAttribute('aria-label') === '2 모델');

    // A model in use (imported, no image/surface/rig) reaches Unity directly; 재질·리깅 are optional, not blockers.
    await page.evaluate(() => { const w = window as any; w.fixture.objects[0].accepted = { 'model:main': 'model-a' }; w.renderFixture(); });
    await page.getByTestId('graphics-go-unity').waitFor();
    assert.match(await step('3 재질').getAttribute('aria-description') ?? '', /선택 사항/);
    await page.getByTestId('graphics-go-files').click();
    await page.waitForFunction(() => document.querySelector('.gs-creation-stages [aria-current="step"]')?.getAttribute('aria-label') === '7 Unity 전달');
    assert.equal(await page.getByTestId('graphics-stage-gate').count(), 0);
    assert.match(await page.getByTestId('graphics-guide-primary').innerText(), /내보내기/, await page.getByTestId('graphics-guide').innerText());

    // Rename: dialog with ✕/취소, sends only update-object name.
    await page.getByTestId('graphics-object-rename-crate').click();
    await page.getByTestId('graphics-object-rename-dialog').locator('input').fill('큰 나무 상자');
    await page.getByTestId('graphics-object-rename-save').click();
    await page.waitForFunction(() => (window as any).fixture.objects[0].name === '큰 나무 상자');

    // Style guide: chip → dialog → toggles → one set-style-guide action; the chip shows the summary.
    await page.getByTestId('graphics-style-guide').click();
    const dialog = page.getByTestId('graphics-style-guide-dialog');
    await dialog.getByRole('button', { name: '판타지', exact: true }).click();
    await dialog.getByRole('button', { name: '밝은 색', exact: true }).click();
    await page.getByTestId('graphics-style-guide-save').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="graphics-style-guide"]')?.textContent?.includes('판타지 · 밝은 색'));

    // A prepared request whose frozen input is no longer the one in use says so on the cost card.
    await page.evaluate(() => { const w = window as any; w.fixture.objects[0].accepted['design:main'] = 'design-b'; w.fixture.tasks = [{ id: 'cost', objectId: 'crate', taskId: 'M01', createdAt: '2026-11-02', updatedAt: '2026-11-02', status: 'awaiting_approval', inputVersionIds: ['design-a'], outputVersionIds: [], settings: {}, instruction: '', requestHash: 'h', backendJobIds: [], message: '요청을 저장했습니다.', localOnly: false, cost: { provider: 'Tripo API', credits: 30, basis: '모델 1개' } }]; w.renderFixture(); });
    await step('2 모델').click();
    assert.match(await page.getByTestId('graphics-cost-stale-cost').innerText(), /현재 사용 중과 다름/);
    assert.match(await page.getByTestId('graphics-object-badge-crate').innerText(), /확인 필요/);

    assert.deepEqual(await page.evaluate(() => (window as any).actions.map((a: any) => a.kind)), ['update-object', 'set-style-guide']);
    assert.deepEqual(await page.evaluate(() => (window as any).actions[0].patch), { name: '큰 나무 상자' });

    // 참고 이미지: [참고 추가] offers a file import and a project-image picker on the image step.
    await step('1 이미지').click();
    await page.getByTestId('graphics-reference-add').click();
    assert.equal(await page.getByTestId('graphics-reference-from-file').isVisible(), true);
    assert.equal(await page.getByTestId('graphics-reference-from-project').isVisible(), true);
    await page.getByTestId('graphics-reference-from-file').click();
    await page.waitForFunction(() => (window as any).actions.some((a: any) => a.kind === 'import' && a.role === 'design'));
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});
