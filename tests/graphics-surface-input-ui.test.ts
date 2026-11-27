import { revealGraphicsControl, openGraphicsInspection, clickGraphicsVersion } from './graphics-ui-disclosures';
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultCreation } from '../shared/graphics-creation';

test('surface UI makes the accepted model and unadopted matching UV explicit without implicitly generating or adopting', { timeout: 60000 }, async () => {
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const { build } = await import('esbuild'), { _electron: electron } = await import('playwright');
  const { default: electronBinary } = await import('electron');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'graphics-surface-input-ui-'));
  const creation = defaultCreation('prop');
  creation.stageSettings.surface!.instruction = '상자의 금속 무늬를 유지';
  creation.stageSettings.surface!.values = { surfaceOperation: 'texture', uvMode: 'tripo', textureMode: 'tripo', textureReference: 'auto', textureSize: 4096, count: 1 };
  const object = { id: 'chest', name: '상자', kind: 'prop', createdAt: '', selectedTasks: [], instruction: '', settings: {}, references: [], accepted: { 'model:main': 'repaired' }, creation };
  const version = (id: string, label: string, sourceVersionIds: string[], slot = 'main', objectId = object.id) => ({ id, objectId, role: 'model', slot, label, files: [], createdAt: '2026-10-14T01:00:00Z', sourceVersionIds, provenance: { type: 'local' }, warnings: [] });
  const task = (id: string, taskId: string, output: string, status = 'review', objectId = object.id) => ({ id, taskId, objectId, outputVersionIds: [output], status, inputVersionIds: ['repaired'], settings: {}, instruction: '', createdAt: '', updatedAt: '', backendJobIds: [], message: '', requestHash: id, localOnly: true });
  const initial = { schemaVersion: 1, id: 'ws', projectId: 'p', revision: 0, objects: [object], versions: [
    version('repaired', '뒷판을 보완한 상자', ['original']), version('uv', '새 면까지 펼친 UV', ['repaired']),
    version('old-branch', '다른 원본의 UV', ['original']), version('other-part', '다른 파트 UV', ['repaired'], 'part-body'),
    version('other-object', '다른 오브젝트 UV', ['repaired'], 'main', 'not-chest'), version('cancelled-uv', '취소된 UV', ['repaired']),
  ], tasks: [task('repair-task', 'M09', 'repaired'), task('uv-task', 'T02', 'uv'), task('old-branch-task', 'T02', 'old-branch'), task('part-task', 'T02', 'other-part'), task('object-task', 'T02', 'other-object', 'review', 'not-chest'), task('cancelled-task', 'T02', 'cancelled-uv', 'cancelled')], deliveries: [] };
  const entry = `
    import React,{useState}from'react';import{createRoot}from'react-dom/client';
    import{GraphicsStudio}from${JSON.stringify(path.resolve('src/GraphicsStudio.tsx'))};
    import${JSON.stringify(path.resolve('src/style.css'))};
    window.desktop={assetUrl:()=>'',call:()=>{throw Error('Unexpected desktop request')}};window.actions=[];
    const project={schemaVersion:1,id:'p',name:'UV input fixture',style:'',height:1,unityPath:'',unityFolder:'',createdAt:'',updatedAt:'',revision:0,assets:[],parts:[],jobs:[],assemblies:[],builds:[],demo:false};
    function Harness(){const[workspace,setWorkspace]=useState(${JSON.stringify(initial)});window.workspace=workspace;
      const action=async value=>{window.actions.push(value);const next=structuredClone(workspace);
        if(value.kind==='accept')next.objects[0].accepted['model:main']=value.versionId;
        else if(value.kind==='update-object')Object.assign(next.objects[0],value.patch);
        else throw Error('Production forbidden in fixture');setWorkspace(next);return next;};
      return <GraphicsStudio project={project} workspace={workspace} busy={false} onAction={action}/>;
    }createRoot(document.getElementById('root')).render(<Harness/>);`;
  await build({ stdin: { contents: entry, loader: 'tsx', resolveDir: process.cwd() }, bundle: true, format: 'iife', outfile: path.join(root, 'ui.js'), jsx: 'automatic', logLevel: 'silent' });
  fs.writeFileSync(path.join(root, 'index.html'), '<!doctype html><html lang="ko"><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'self\'; style-src \'self\' \'unsafe-inline\'; connect-src \'none\'"><link rel="stylesheet" href="ui.css"></head><body style="margin:0"><div id="root"></div><script src="ui.js"></script></body></html>');
  fs.writeFileSync(path.join(root, 'main.cjs'), `const{app,BrowserWindow}=require('electron');app.setPath('userData',${JSON.stringify(path.join(root, 'profile'))});app.whenReady().then(()=>{const w=new BrowserWindow({show:false,width:1280,height:1000,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});w.loadFile(${JSON.stringify(path.join(root, 'index.html'))});});`);
  const app = await electron.launch({ executablePath: electronBinary as unknown as string, args: [path.join(root, 'main.cjs')] });
  try {
    const page = await app.firstWindow(), errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message)); page.setDefaultTimeout(8000);
    await revealGraphicsControl(page.getByTestId('graphics-version-repaired'));
    await clickGraphicsVersion(page.getByTestId('graphics-version-repaired'));
    await openGraphicsInspection(page);
    assert.equal(await page.getByTestId('graphics-repair-uv-warning').isVisible(), true);
    await page.getByRole('button', { name: 'UV 준비로 이동', exact: true }).click();
    assert.equal(await page.getByRole('button', { name: 'UV 준비', exact: true }).getAttribute('aria-pressed'), 'true');
    assert.equal(await page.getByRole('button', { name: '로컬 UV', exact: true }).getAttribute('aria-pressed'), 'true');
    assert.equal(await page.getByTestId('graphics-surface-input-model').getAttribute('data-version-id'), 'repaired');
    const pending = page.getByTestId('graphics-pending-uv-results');
    assert.match(await pending.innerText(), /새 면까지 펼친 UV/);
    assert.doesNotMatch(await pending.innerText(), /다른 원본|다른 파트|다른 오브젝트|취소된/);
    assert.equal(await pending.getByRole('button', { name: '이 UV 결과 보기', exact: true }).count(), 1);
    assert.equal(await page.evaluate(() => (window as any).actions.length), 0);
    const saveButton = page.locator('button').filter({ hasText: /^옵션 저장$/ });
    await revealGraphicsControl(saveButton);
    await saveButton.click();
    await page.waitForFunction(() => (window as any).actions.length === 1);
    const saved = await page.evaluate(() => (window as any).workspace.objects[0]);
    assert.equal(saved.creation.stageSettings.surface.instruction, creation.stageSettings.surface!.instruction);
    assert.equal(saved.creation.stageSettings.surface.values.textureSize, 4096);
    assert.equal(saved.creation.stageSettings.surface.values.uvMode, 'local');
    assert.deepEqual(saved.accepted, object.accepted);
    await page.getByRole('button', { name: '텍스처 · 재질', exact: true }).click();
    assert.match(await page.getByTestId('graphics-surface-input').innerText(), /텍스처 실행이 UV 준비를 대신 실행하지 않습니다/);
    await page.getByTestId('graphics-view-pending-uv-uv').click();
    assert.equal(await page.getByTestId('graphics-version-uv').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.getByTestId('graphics-repair-uv-warning').count(), 0);
    assert.equal(await page.getByTestId('graphics-surface-input-model').getAttribute('data-version-id'), 'repaired');
    assert.equal(await page.evaluate(() => (window as any).actions.length), 1);
    await page.getByTestId('graphics-accept-preview').click();
    await page.waitForFunction(() => (window as any).workspace.objects[0].accepted['model:main'] === 'uv');
    assert.equal(await page.getByTestId('graphics-surface-input-model').getAttribute('data-version-id'), 'uv');
    assert.equal(await page.getByTestId('graphics-pending-uv-results').count(), 0);
    await revealGraphicsControl(page.locator('.gs-execution-summary'));
    assert.match(await page.getByLabel('실행 설정 요약', { exact: true }).innerText(), /실행할 모델.*새 면까지 펼친 UV/);
    assert.deepEqual(await page.evaluate(() => (window as any).actions.map((action: any) => action.kind)), ['update-object', 'accept']);
    assert.deepEqual(await page.evaluate(() => (window as any).workspace.versions), initial.versions);
    assert.deepEqual(await page.evaluate(() => (window as any).workspace.tasks), initial.tasks);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('exact repaired texture offers one explicit local UV recovery and leaves acceptance to the user', { timeout: 60000 }, async () => {
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const { build } = await import('esbuild'), { _electron: electron } = await import('playwright');
  const { default: electronBinary } = await import('electron');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'graphics-surface-recovery-ui-'));
  const object = { id: 'chest', name: '상자', kind: 'prop', createdAt: '', selectedTasks: [], instruction: '', settings: {}, references: [], accepted: { 'model:main': 'repair' }, creation: defaultCreation('prop') };
  const version = (id: string, sourceVersionIds: string[], type: string) => ({ id, objectId: object.id, role: 'model', slot: 'main', label: id, files: [], createdAt: '', sourceVersionIds, provenance: { type }, warnings: [] });
  const task = (id: string, taskId: string, input: string, output: string) => ({ id, taskId, objectId: object.id, outputVersionIds: [output], status: 'review', inputVersionIds: [input], settings: {}, instruction: '', createdAt: '', updatedAt: '', backendJobIds: [], message: '', requestHash: id, localOnly: false });
  const initial = { schemaVersion: 1, id: 'ws', projectId: 'p', revision: 0, objects: [object], versions: [version('original', [], 'tripo'), version('repair', ['original'], 'codex'), version('texture', ['repair'], 'tripo'), version('unrelated-texture', ['original'], 'tripo')], tasks: [task('m09', 'M09', 'original', 'repair'), { ...task('t03', 'T03', 'repair', 'texture'), paidApproval: { requestHash: 't03', provider: 'Tripo API', credits: 20, approvedAt: '' } }, { ...task('unrelated', 'T03', 'original', 'unrelated-texture'), status: 'cancelled' }], deliveries: [] };
  const entry = `
    import React,{useState}from'react';import{createRoot}from'react-dom/client';
    import{GraphicsStudio}from${JSON.stringify(path.resolve('src/GraphicsStudio.tsx'))};
    import${JSON.stringify(path.resolve('src/style.css'))};
    window.desktop={assetUrl:()=>'',call:()=>{throw Error('Unexpected desktop request')}};window.actions=[];
    const project={schemaVersion:1,id:'p',name:'UV recovery fixture',style:'',height:1,unityPath:'',unityFolder:'',createdAt:'',updatedAt:'',revision:0,assets:[],parts:[],jobs:[],assemblies:[],builds:[],demo:false};
    function Harness(){const[workspace,setWorkspace]=useState(${JSON.stringify(initial)});window.workspace=workspace;
      window.setRecoveryStatus=status=>setWorkspace(current=>{const next=structuredClone(current);next.tasks[1].status=status;next.tasks[1].message='기존 결과를 보존하는 로컬 처리';return next;});
      window.finishRepair=()=>setWorkspace(current=>{const next=structuredClone(current);next.versions.push({...next.versions[2],id:'recovered',label:'빈 면 복구본',provenance:{type:'local'},sourceVersionIds:['texture'],surfaceRepair:{schemaVersion:1,providerVersionId:'texture',repairVersionId:'repair',originalVersionId:'original',reportPath:'local/report.json'},warnings:['공유한 무늬와 경계를 확인하세요.']});next.tasks[1].status='review';delete next.tasks[1].surfaceRecoveryVersionId;next.tasks[1].outputVersionIds.push('recovered');return next;});
      const action=async value=>{window.actions.push(value);const next=structuredClone(workspace);
        if(value.kind==='repair-surface-uv'||value.kind==='recover'){next.tasks[1].surfaceRecoveryVersionId='texture';next.tasks[1].status='running';next.tasks[1].message='기존 결과를 보존하는 로컬 처리';}
        else if(value.kind==='accept')next.objects[0].accepted['model:main']=value.versionId;
        else throw Error('Production forbidden in fixture');setWorkspace(next);return next;};
      return <GraphicsStudio project={project} workspace={workspace} busy={false} onAction={action}/>;
    }createRoot(document.getElementById('root')).render(<Harness/>);`;
  await build({ stdin: { contents: entry, loader: 'tsx', resolveDir: process.cwd() }, bundle: true, format: 'iife', outfile: path.join(root, 'ui.js'), jsx: 'automatic', logLevel: 'silent' });
  fs.writeFileSync(path.join(root, 'index.html'), '<!doctype html><html lang="ko"><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'self\'; style-src \'self\' \'unsafe-inline\'; connect-src \'none\'"><link rel="stylesheet" href="ui.css"></head><body style="margin:0"><div id="root"></div><script src="ui.js"></script></body></html>');
  fs.writeFileSync(path.join(root, 'main.cjs'), `const{app,BrowserWindow}=require('electron');app.setPath('userData',${JSON.stringify(path.join(root, 'profile'))});app.whenReady().then(()=>{const w=new BrowserWindow({show:false,width:1280,height:1000,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});w.loadFile(${JSON.stringify(path.join(root, 'index.html'))});});`);
  const app = await electron.launch({ executablePath: electronBinary as unknown as string, args: [path.join(root, 'main.cjs')] });
  try {
    const page = await app.firstWindow(), errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message)); page.setDefaultTimeout(8000);
    await revealGraphicsControl(page.getByTestId('graphics-version-unrelated-texture'));
    await clickGraphicsVersion(page.getByTestId('graphics-version-unrelated-texture'));
    await openGraphicsInspection(page);
    assert.equal(await page.getByTestId('graphics-surface-repair').count(), 0);
    await revealGraphicsControl(page.getByTestId('graphics-version-texture'));
    await clickGraphicsVersion(page.getByTestId('graphics-version-texture'));
    await openGraphicsInspection(page);
    assert.equal(await page.getByTestId('graphics-surface-repair').isVisible(), true);
    assert.match(await page.getByTestId('graphics-surface-repair').innerText(), /추가 API 비용·GPT 호출 없음/);
    assert.equal(await page.evaluate(() => (window as any).actions.length), 0);
    await page.getByTestId('graphics-repair-surface-uv').click();
    await page.waitForFunction(() => (window as any).actions.length === 1);
    assert.equal(await page.getByTestId('graphics-repair-surface-uv').isDisabled(), true);
    const status = page.getByTestId('graphics-current-task-t03');
    assert.match(await status.innerText(), /로컬 빈 면 UV 복구 중/);
    assert.equal(await status.getAttribute('aria-busy'), 'true');
    assert.equal(await status.getByRole('button', { name: '로컬 빈 면 UV 복구 중지', exact: true }).isVisible(), true);
    assert.match(await page.locator('.gs-notice').first().innerText(), /복구를 시작했습니다/);
    await page.getByTestId('graphics-repair-surface-uv').evaluate((button: HTMLButtonElement) => button.click());
    assert.deepEqual(await page.evaluate(() => (window as any).actions), [{ kind: 'repair-surface-uv', versionId: 'texture' }]);
    assert.deepEqual(await page.evaluate(() => (window as any).workspace.objects[0].accepted), object.accepted);
    await page.evaluate(() => (window as any).setRecoveryStatus('cancelled'));
    // The running task's stop button has the same words; await the cancelled
    // task itself before opening the newly mounted recent-status disclosure.
    await status.and(page.locator('.gs-job-cancelled')).waitFor({ state: 'attached' });
    await revealGraphicsControl(status);
    assert.equal(await status.isVisible(), true);
    assert.match(await status.innerText(), /로컬 빈 면 UV 복구 중지/);
    assert.doesNotMatch(await status.innerText(), /원격 상태 확인 필요|과금 취소/);
    await page.evaluate(() => (window as any).setRecoveryStatus('failed'));
    await status.filter({ hasText: '로컬 빈 면 UV 복구 실패' }).waitFor({ state: 'attached' });
    assert.match(await status.innerText(), /로컬 빈 면 UV 복구 실패/);
    assert.equal(await page.getByTestId('graphics-recover-t03').innerText(), '저장된 빈 면 UV 복구 · 무료');
    await page.getByTestId('graphics-recover-t03').click();
    await page.waitForFunction(() => (window as any).workspace.tasks[1].status === 'running');
    assert.match(await status.innerText(), /로컬 빈 면 UV 복구 중/);
    await page.evaluate(() => (window as any).finishRepair());
    await revealGraphicsControl(page.getByTestId('graphics-surface-repair-result'));
    await page.getByTestId('graphics-surface-repair-result').waitFor();
    assert.equal(await page.getByTestId('graphics-repair-surface-uv').count(), 0);
    await page.getByTestId('graphics-surface-repair-result').click();
    await openGraphicsInspection(page);
    assert.equal(await page.getByTestId('graphics-surface-repair-complete').isVisible(), true);
    assert.equal(await page.getByTestId('graphics-surface-repair').count(), 0);
    assert.match(await page.getByLabel('결과 검토 사항', { exact: true }).innerText(), /공유한 무늬와 경계/);
    assert.deepEqual(await page.evaluate(() => (window as any).workspace.objects[0].accepted), object.accepted);
    assert.deepEqual(await page.evaluate(() => (window as any).workspace.versions.slice(0, 4)), initial.versions);
    assert.deepEqual(await page.evaluate(() => (window as any).workspace.tasks[1].paidApproval), { requestHash: 't03', provider: 'Tripo API', credits: 20, approvedAt: '' });
    assert.deepEqual(await page.evaluate(() => (window as any).workspace.tasks[1].outputVersionIds), ['texture', 'recovered']);
    await page.getByRole('navigation', { name: '제작 단계', exact: true }).getByRole('button', { name: '3 재질', exact: true }).click();
    await revealGraphicsControl(page.getByTestId('graphics-version-texture'));
    await clickGraphicsVersion(page.getByTestId('graphics-version-texture'));
    await openGraphicsInspection(page);
    await page.getByTestId('graphics-task-result-t03').click();
    assert.equal(await page.getByTestId('graphics-version-recovered').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.getByTestId('graphics-accept-preview').isEnabled(), true);
    await page.getByTestId('graphics-accept-preview').click();
    await page.waitForFunction(() => (window as any).workspace.objects[0].accepted['model:main'] === 'recovered');
    assert.deepEqual(await page.evaluate(() => (window as any).actions.map((action: any) => action.kind)), ['repair-surface-uv', 'recover', 'accept']);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});
