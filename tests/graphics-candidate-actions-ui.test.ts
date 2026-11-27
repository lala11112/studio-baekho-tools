import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultCreation } from '../shared/graphics-creation';

test('image candidate cards: visible 사용 ↔ 사용 취소 · 다시 만들기 · 빼기, shared undo toast, step footer', { timeout: 120000 }, async () => {
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const { build } = await import('esbuild'), { _electron: electron } = await import('playwright'), { default: electronBinary } = await import('electron');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'graphics-candidate-actions-ui-'));
  const creation = defaultCreation('prop');
  const object = { id: 'crate', name: '상자', kind: 'prop', createdAt: '', selectedTasks: [], instruction: '', settings: {}, references: [], accepted: {}, creation };
  const design = (id: string, label: string) => ({ id, objectId: 'crate', role: 'design', slot: 'main', label, files: [{ path: `${id}.png`, kind: 'image', sha256: 'a'.repeat(64), bytes: 1 }], createdAt: '2026-11-01', sourceVersionIds: [], provenance: { type: 'local', jobId: 'img' }, warnings: [] });
  const task = { id: 'img', objectId: 'crate', taskId: 'I01', createdAt: '2026-11-01', updatedAt: '2026-11-01', status: 'review', inputVersionIds: [], outputVersionIds: ['d1', 'd2'], settings: { count: 2 }, instruction: '', requestHash: 'h', backendJobIds: [], message: '', localOnly: false };
  const initial = { schemaVersion: 1, id: 'ws', projectId: 'p', revision: 0, objects: [object], versions: [design('d1', '디자인 1'), design('d2', '디자인 2')], tasks: [task], deliveries: [] };
  const entry = `import React,{useState}from'react';import{createRoot}from'react-dom/client';import{GraphicsStudio}from${JSON.stringify(path.resolve('src/GraphicsStudio.tsx'))};import${JSON.stringify(path.resolve('src/style.css'))};import${JSON.stringify(path.resolve('src/ui-common.css'))};
    const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
    window.desktop={assetUrl:()=>png,call:()=>{throw Error('Unexpected desktop request')}};window.actions=[];
    const project={schemaVersion:1,id:'p',name:'Candidate fixture',style:'',height:1,unityPath:'',unityFolder:'',createdAt:'',updatedAt:'',revision:0,assets:[],parts:[],jobs:[],assemblies:[],builds:[],demo:false};
    function Harness(){const[workspace,setWorkspace]=useState(${JSON.stringify(initial)});window.workspace=workspace;
      const action=async value=>{window.actions.push(value);const next=structuredClone(window.workspace);const o=next.objects[0];
        if(value.kind==='accept'){const v=next.versions.find(v=>v.id===value.versionId);o.accepted[v.role+':'+v.slot]=v.id;}
        else if(value.kind==='unaccept'){const v=next.versions.find(v=>v.id===value.versionId);if(o.accepted[v.role+':'+v.slot]!==v.id)throw Error('not in use');delete o.accepted[v.role+':'+v.slot];}
        else if(value.kind==='set-version-hidden'){const s=new Set(o.hiddenVersionIds||[]);value.versionIds.forEach(id=>value.hidden?s.add(id):s.delete(id));o.hiddenVersionIds=[...s];}
        else if(value.kind!=='update-object')throw Error('Generation is forbidden in this fixture: '+value.kind);
        next.revision++;window.workspace=next;setWorkspace(next);return next;};
      return <GraphicsStudio project={project} workspace={workspace} busy={false} onAction={action}/>;}
    createRoot(document.getElementById('root')).render(<Harness/>);`;
  await build({ stdin: { contents: entry, loader: 'tsx', resolveDir: process.cwd() }, bundle: true, format: 'iife', outfile: path.join(root, 'ui.js'), jsx: 'automatic', logLevel: 'silent' });
  fs.writeFileSync(path.join(root, 'index.html'), '<!doctype html><html lang="ko"><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'self\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' data:; connect-src \'none\'"><link rel="stylesheet" href="ui.css"></head><body style="margin:0"><div id="root" class="app-body" style="height:100vh"></div><script src="ui.js"></script></body></html>');
  fs.writeFileSync(path.join(root, 'main.cjs'), `const{app,BrowserWindow}=require('electron');app.setPath('userData',${JSON.stringify(path.join(root, 'profile'))});app.whenReady().then(()=>{const w=new BrowserWindow({show:false,width:1440,height:1000,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});w.loadFile(${JSON.stringify(path.join(root, 'index.html'))});});`);
  const app = await electron.launch({ executablePath: electronBinary as unknown as string, args: [path.join(root, 'main.cjs')] });
  try {
    const page = await app.firstWindow(), errors: string[] = []; page.on('pageerror', error => errors.push(error.message)); page.setDefaultTimeout(10000);
    const actions = () => page.evaluate(() => (window as any).actions.map((a: any) => a.kind + ':' + (a.versionId ?? (a.versionIds ?? []).join(',')) + (a.hidden === undefined ? '' : ':' + a.hidden)));
    const accepted = () => page.evaluate(() => (window as any).workspace.objects[0].accepted['design:main']);
    // The results card footer owns 다음 단계 (workbench layout); the left panel's pinned button prepares new images.
    const primary = page.getByTestId('graphics-step-next'), toast = page.getByTestId('undo-toast');
    await page.getByTestId('graphics-object-crate').click();
    await page.getByTestId('graphics-candidate-d1').waitFor();

    // Nothing in use: every card shows the same visible row; 다음 단계 is disabled and the footer hint says why.
    for (const id of ['d1', 'd2']) {
      const card = page.getByTestId(`graphics-candidate-${id}`);
      assert.match(await card.locator('.gs-candidate-actions').innerText(), /사용[\s\S]*다시 만들기[\s\S]*빼기/);
    }
    assert.match(await primary.innerText(), /다음 단계/);
    assert.equal(await primary.isDisabled(), true);
    assert.match(await page.getByTestId('graphics-step-hint').innerText(), /사용/);
    assert.match(await page.getByTestId('graphics-guide-primary').innerText(), /이미지/);
    assert.equal(await page.getByTestId('graphics-step-prev').isVisible(), true);
    assert.equal(await page.getByTestId('graphics-step-prev').isDisabled(), true);

    // 사용 → badge + 사용 취소 in the same spot, stays on this step, toast can undo.
    await page.getByTestId('graphics-accept-image-d2').click();
    await page.getByTestId('graphics-candidate-in-use-d2').waitFor();
    assert.equal(await accepted(), 'd2');
    assert.equal((await page.getByTestId('graphics-unaccept-image-d2').innerText()).trim(), '사용 취소');
    assert.equal(await page.getByTestId('graphics-accept-image-d2').count(), 0);
    assert.equal(await page.getByTestId('graphics-hide-image-d2').count(), 0, 'The in-use card cannot be set aside, so it shows no 빼기');
    assert.match(await toast.innerText(), /사용했어요[\s\S]*되돌리기/);
    assert.equal(await primary.isEnabled(), true);
    assert.equal(await page.getByRole('navigation', { name: '제작 단계' }).getByRole('button', { name: /이미지/ }).getAttribute('aria-current'), 'step');
    await page.getByTestId('undo-toast-undo').click();
    await page.waitForFunction(() => !(window as any).workspace.objects[0].accepted['design:main']);
    await page.getByTestId('graphics-accept-image-d2').waitFor();

    // 사용 취소 → toast → 되돌리기 re-accepts.
    await page.getByTestId('graphics-accept-image-d2').click();
    await page.getByTestId('graphics-unaccept-image-d2').click();
    await page.waitForFunction(() => !(window as any).workspace.objects[0].accepted['design:main']);
    assert.match(await toast.innerText(), /사용을 취소했어요/);
    await page.getByTestId('undo-toast-undo').click();
    await page.waitForFunction(() => (window as any).workspace.objects[0].accepted['design:main'] === 'd2');

    // 빼기 hides (persisted flag), "빼낸 후보 1개 · 다시 보기" restores; toast undo also restores.
    await page.getByTestId('graphics-hide-image-d1').click();
    await page.getByTestId('graphics-hidden-candidates').waitFor();
    assert.equal(await page.getByTestId('graphics-candidate-d1').count(), 0);
    assert.match(await page.getByTestId('graphics-hidden-candidates').innerText(), /빼낸 후보 1개[\s\S]*다시 보기/);
    assert.match(await toast.innerText(), /후보를 뺐어요/);
    await page.getByTestId('undo-toast-undo').click();
    await page.getByTestId('graphics-candidate-d1').waitFor();
    await page.getByTestId('graphics-hide-image-d1').click();
    await page.getByTestId('graphics-hidden-candidates').getByRole('button', { name: '다시 보기' }).click();
    await page.getByTestId('graphics-candidate-d1').waitFor();

    // 다시 만들기 opens a confirm that points to the cost step; 취소 closes it without preparing anything.
    await page.getByTestId('graphics-remake-image-d1').click();
    const dialog = page.getByTestId('graphics-remake-dialog');
    await dialog.waitFor({ state: 'visible' });
    assert.match(await dialog.innerText(), /비용/);
    await page.getByTestId('graphics-remake-cancel').click();
    await dialog.waitFor({ state: 'hidden' });

    assert.deepEqual(await actions(), ['accept:d2', 'unaccept:d2', 'accept:d2', 'unaccept:d2', 'accept:d2', 'set-version-hidden:d1:true', 'set-version-hidden:d1:false', 'set-version-hidden:d1:true', 'set-version-hidden:d1:false']);

    // 다음 단계 only moves to the model step.
    await primary.click();
    await page.waitForFunction(() => document.querySelector('.gs-creation-stages [aria-current="step"]')?.getAttribute('aria-label')?.includes('모델'));
    assert.equal((await actions()).length, 9);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});
