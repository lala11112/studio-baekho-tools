'use strict';
// Problems found in a hands-on test: an empty scene looked like a broken integration, the install notice never
// went away, the update steps were not explained where saving waits for them, and the preview weapon ignored the form.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { Controller } = require('../src/controller.cjs');

const source = fs.readFileSync(path.join(__dirname, '../renderer/app.js'), 'utf8');
const between = (start, end) => source.slice(source.indexOf(start), source.indexOf(end));
const clip = { guid: 'a'.repeat(32), localId: '7400000', name: 'Attack', length: 1 };

function renderer(initial = {}) {
  const elements = new Map(), updates = [];
  const element = id => {
    if (!elements.has(id)) elements.set(id, { id, value: '', hidden: false, textContent: '', innerHTML: '', className: '',
      classList: { toggle() {}, remove() {}, add() {} }, setAttribute() {} });
    return elements.get(id);
  };
  // Stands in for the controller: settings it is given come back in the next state.
  const api = { getState: async () => vm.runInContext('({ ...state })', context),
    updateSettings: async patch => { updates.push({ ...patch }); context.patch = patch; vm.runInContext('state.settings = { ...state.settings, ...patch }', context); return {}; } };
  const context = vm.createContext({ URLSearchParams, window: { autoHitTimer: api, location: { search: '' } },
    document: { getElementById: element, documentElement: { classList: { toggle() {} } } },
    render() {}, renderSearch() {}, renderFooter() {}, renderButtons() {}, cancelAnimationFrame() {}, stopPlayback() {} });
  vm.runInContext(between('  const api =', '  async function run('), context);
  vm.runInContext(between('  function renderProject(', '  function renderSearch('), context);
  vm.runInContext(between('  function integrationNotice(', '  function renderHits('), context);
  const run = code => vm.runInContext(code, context);
  context.initial = { projectPath: 'C:/Game', connection: { ready: true }, actors: [], jobs: [], settings: {}, capabilities: {}, ...initial };
  run('acceptState(initial)');
  return { run, context, element, api, updates };
}

test('an empty character list explains the scene and keeps the integration update out of the way', () => {
  const ui = renderer();
  ui.run('renderProject()');
  assert.match(ui.element('actor-settings').innerHTML, /Unity에서 캐릭터가 있는 게임 씬을 열면 목록이 나와요/);
  const project = ui.element('project-detail').innerHTML;
  assert.match(project, /<details id="integration-advanced"[^>]*>.*앱이 업데이트를 요청할 때만 누르세요/s);
  assert.match(project, /id="install-integration" class="text-button"/);
  assert.doesNotMatch(project, /업데이트가 필요해요/);
  assert.equal(ui.run('integrationUpdateNeeded()'), false, 'no character is not a reason to update');
});

test('the update button stands out only when Unity answered without the needed feature', () => {
  const actors = [{ id: 'actor', label: 'Game/Player', weapons: [] }];
  const asking = renderer({ actors, actorId: 'actor', capabilities: {} });
  asking.run('renderProject()');
  assert.doesNotMatch(asking.element('project-detail').innerHTML, /class="button">Unity 연동 업데이트/, 'still refreshing is not a request');
  assert.doesNotMatch(asking.element('actor-settings').innerHTML, /게임 씬을 열면/);

  const needed = renderer({ actors, actorId: 'actor', capabilities: { attackTiming: false } });
  needed.run('renderProject()');
  assert.match(needed.element('project-detail').innerHTML, /업데이트가 필요해요.*id="install-integration" class="button">Unity 연동 업데이트/s);

  const offline = renderer({ connection: { ready: false, message: 'Unity 응답 없음' } });
  offline.run('renderProject()');
  assert.match(offline.element('project-detail').innerHTML, /class="button">Unity 연동 설치 \/ 복구/);
});

test('where saving waits for the update, the steps after pressing it are spelled out', () => {
  const actors = [{ id: 'actor', label: 'Game/Player', weapons: [] }];
  const needed = renderer({ actors, actorId: 'actor', capabilities: { attackTiming: false } });
  const steps = needed.run('integrationNotice()');
  assert.match(steps, /저장하려면 Unity 연동 업데이트가 필요해요/);
  assert.match(steps, /<li>1단계 ‘Unity 연동 업데이트’<\/li><li>Unity 창 클릭 \(새로고침·컴파일 기다리기\)<\/li><li>‘새로고침’<\/li>/);
  assert.equal(needed.run("suggestionError({ timingSuggestions: { actionEnd: { time: .5 } } }, 'actionEnd')"), 'Unity 연동을 업데이트하세요.');

  const empty = renderer();
  assert.match(empty.run('integrationNotice()'), /게임 씬을 연 다음 ‘새로고침’/);
  assert.doesNotMatch(empty.run('integrationNotice()'), /연동 업데이트/, 'an empty scene never asks for an update');
  const refreshing = renderer({ actors, actorId: 'actor', capabilities: {} });
  assert.equal(refreshing.run('integrationNotice()'), '');
  assert.ok(refreshing.run("suggestionError({ timingSuggestions: { actionEnd: { time: .5 } } }, 'actionEnd')"), 'suggestions stay blocked while timing is unavailable');
  assert.equal(renderer({ actors, actorId: 'actor', capabilities: { attackTiming: true } }).run('integrationNotice()'), '');
});

test('a dismissed notice stays closed, and finished-step notices close when the person moves on', () => {
  const ui = renderer({ notice: '연결 모듈 설치 요청을 준비했습니다.' });
  ui.run('renderNotice()');
  assert.equal(ui.element('notice').hidden, false);
  const dismiss = source.split(/\r?\n/).find(line => line.includes("button?.id === 'dismiss-notice'"));
  ui.run(`(() => { const button = { id: 'dismiss-notice' }; ${dismiss.trim()} })()`);
  assert.equal(ui.element('notice').hidden, true);
  ui.context.next = { ...ui.run('state'), notice: '연결 모듈 설치 요청을 준비했습니다.' };
  ui.run('acceptState(next); renderNotice()');
  assert.equal(ui.element('notice').hidden, true, 'the same notice in a later state stays dismissed');
  ui.context.next = { ...ui.run('state'), notice: 'Unity 목록을 읽지 못했습니다.' };
  ui.run('acceptState(next); renderNotice()');
  assert.equal(ui.element('notice').hidden, false, 'a different notice is shown');

  const local = renderer();
  local.run("showNotice('검토한 공격 데이터를 저장했습니다.', 'success'); moveOn()");
  assert.equal(local.element('notice').hidden, true);
  local.run("showNotice('작업 수정 실패: 오류', 'error'); moveOn()");
  assert.equal(local.element('notice').hidden, false, 'errors stay until dismissed');
});

test('the preview weapon follows the form in the job name only until the person picks one', async () => {
  const weapons = [{ id: 'water', label: 'Hand_R/Water_Spear', active: true }, { id: 'fire', label: 'Hand_R/Fire_Katana', active: true }, { id: 'body', label: 'Body', active: true }];
  const job = (id, extra) => ({ id, status: 'draft', duration: 1, windows: [], frames: [], clip: { ...clip, ...extra } });
  const ui = renderer({ actors: [{ id: 'actor', label: 'Game/Player', weapons }], actorId: 'actor', settings: { actorId: 'actor' },
    jobs: [job('fire-job', { name: 'Attack01', stateName: 'FireCombo1', path: 'Assets/Anim/Attack01.anim' }), job('earth-job', { name: '흙폼_공격' }),
      job('plain-job', { name: 'Combo1', path: 'Assets/Anim/Combo1.anim' }), job('environment-job', { name: 'EnvironmentIdle' })], selectedJobId: 'fire-job' });
  assert.equal(ui.run("jobForm(state.jobs[0])"), 'fire');
  assert.equal(ui.run("jobForm(state.jobs[1])"), 'earth');
  assert.equal(ui.run("jobForm(state.jobs[2])"), '');
  assert.equal(ui.run("jobForm(state.jobs[3])"), '', '"iron" inside another word is not a form');
  assert.equal(ui.run("jobForm({ clip: { name: 'Fire_to_Water' } })"), '', 'two forms are ambiguous');
  assert.equal(ui.run("formWeaponId(state.jobs[0], state.actors[0].weapons)"), 'fire');
  assert.equal(ui.run("formWeaponId(state.jobs[0], [state.actors[0].weapons[1]])"), '', 'a single weapon leaves nothing to choose');
  // In the game only the current form's weapon is switched on: a Fire attack still gets the hidden katana.
  assert.equal(ui.run("formWeaponId(state.jobs[0], [{ id: 'water', label: 'Grip/Water_Spear', active: true }, { id: 'fire', label: 'Grip/Fire_Katana_Right', active: false }])"), 'fire');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(ui.updates, [{ weaponId: 'fire' }], 'selecting a Fire job preselects the Fire weapon');

  ui.context.next = { ...ui.run('state'), settings: { actorId: 'actor', weaponId: 'fire' }, selectedJobId: 'plain-job' };
  ui.run('acceptState(next)');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(ui.updates.at(-1), { weaponId: '' }, 'a job without a form returns to the default it replaced');

  ui.context.next = { ...ui.run('state'), settings: { actorId: 'actor', weaponId: 'water' }, selectedJobId: 'fire-job' };
  ui.run('weaponPicked = true; acceptState(next)');
  assert.equal(ui.run('autoWeaponChoice()'), null, 'a weapon the person chose is never replaced');
  ui.run('weaponPicked = false; autoWeaponId = ""');
  assert.equal(ui.run('autoWeaponChoice()'), null, 'a weapon chosen before this session counts as the person\'s choice');

  ui.context.next = { ...ui.run('state'), settings: { actorId: 'actor', weaponId: '' }, jobs: [{ ...ui.run('state').jobs[0], contextKey: 'actor||' }] };
  ui.run('acceptState(next)');
  assert.equal(ui.run('autoWeaponChoice()'), null, 'captured work keeps the weapon it was captured with');
});

function controller({ failActors = false } = {}) {
  let actorsFail = failActors;
  const client = { projectPath: 'C:/Game', heartbeat: () => ({ ready: true }), mediaPath: value => value,
    command: async command => {
      if (command === 'actors') { if (actorsFail) throw new Error('Unity 목록을 읽지 못했습니다.'); return { actors: [{ id: 'actor' }] }; }
      if (command === 'targets') return { capabilities: { attackTiming: true }, sources: [], targets: [], groups: [] };
      return {};
    } };
  const store = { load: () => ({ jobs: [], settings: {} }), save() {}, savePreferences() {} };
  const c = new Controller({ store, clientFactory: () => client, ai: { status: async () => ({ available: true, authenticated: true }) },
    install: async () => ({ message: '연결 모듈 설치 요청을 준비했습니다. Unity 창을 클릭하면 파일을 새로고침해 설치하고, 컴파일이 끝나면 ‘새로고침’을 누르세요.' }) });
  return { c, recover() { actorsFail = false; } };
}

test('the install notice goes away after the next successful refresh or when the person moves on', async () => {
  const { c } = controller(); await c.connectProject('C:/Game');
  await c.installIntegration();
  assert.match(c.state.notice, /연결 모듈 설치 요청/);
  await c.refreshCatalog();
  assert.equal(c.state.notice, '', 'a successful refresh clears it');

  await c.installIntegration();
  c.addJobs([clip]);
  assert.equal(c.state.notice, '', 'adding work clears it');
  await c.installIntegration(); c.selectJob(c.state.jobs[0].id);
  assert.equal(c.state.notice, '', 'choosing work clears it');
});

test('a refresh failure stays until Unity answers again; other errors stay until dismissed', async () => {
  const { c, recover } = controller({ failActors: true }); await c.connectProject('C:/Game');
  assert.equal(c.state.notice, 'Unity 목록을 읽지 못했습니다.');
  c.addJobs([clip]);
  assert.equal(c.state.notice, 'Unity 목록을 읽지 못했습니다.', 'moving on does not hide an unresolved failure');
  recover(); await c.refreshCatalog();
  assert.equal(c.state.notice, '');

  c.setNotice('저장 복구가 필요합니다.');
  await c.refreshCatalog(); c.selectJob(c.state.jobs[0].id);
  assert.equal(c.state.notice, '저장 복구가 필요합니다.');
  c.state.notice = '외부에서 쓴 알림';
  c.clearNotice('refresh'); c.clearNotice('next');
  assert.equal(c.state.notice, '외부에서 쓴 알림', 'a notice written directly to state is never cleared by the controller');
});
