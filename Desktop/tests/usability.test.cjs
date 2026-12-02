'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Hands-on usability fixes: readable errors, scene guidance, labeled select fields,
// and accurate preset guidance. Runs the production setup controller on a small DOM.
function setup(overrides = {}) {
  class Element {
    constructor(tag) {
      this.tagName = tag; this.children = []; this.events = {}; this.value = '';
      this.textContent = ''; this.hidden = false; this.disabled = false; this.checked = false;
      const classes = new Set();
      this.classList = { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)), add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) };
    }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; }
    get options() { return this.children.filter(child => child.tagName === 'option'); }
    setAttribute() {}
    addEventListener(name, callback) { (this.events[name] ||= []).push(callback); }
    async emit(name) { for (const callback of this.events[name] || []) await callback(); }
    querySelectorAll(selector) {
      const tags = selector.split(',').map(value => value.trim());
      return this.children.flatMap(child => [...(tags.includes(child.tagName) ? [child] : []), ...child.querySelectorAll(selector)]);
    }
  }
  const elements = new Map();
  const get = id => {
    if (!elements.has(id)) elements.set(id, new Element(['adapter', 'source', 'action', 'editorCandidate', 'winner'].includes(id) ? 'select' : 'div'));
    return elements.get(id);
  };
  get('goal').value = '묵직하지만 콤보 흐름은 끊기지 않는 타격감';
  get('candidateTotal').value = '4';
  const parameters = [
    { id: 'step.0.hitstop.mode', label: 'Mode', group: 'hitstop', targetId: 'step.0', minimum: 0, maximum: 2, baseline: 0, kind: 'enum', options: ['Inherit', 'Off', 'Override'], useSuggestedRange: true, suggestedMinimum: 0, suggestedMaximum: 2 },
    { id: 'step.0.hitstop.scope', label: 'Scope', group: 'hitstop', targetId: 'step.0', minimum: 0, maximum: 3, baseline: 3, kind: 'enum', options: ['Global', 'Attacker', 'Victim', 'Both'], useSuggestedRange: true, suggestedMinimum: 0, suggestedMaximum: 3 },
    { id: 'step.0.hitstop.duration', label: 'Duration', group: 'hitstop', targetId: 'step.0', minimum: 0, maximum: 1, baseline: 0.1, kind: 'number', unit: 's', useSuggestedRange: true, suggestedMinimum: 0.05, suggestedMaximum: 0.2 },
  ];
  const defaultRequest = { schemaVersion: 2, adapterId: 'fixture', sourceGuid: 'source', durationSeconds: 10, seed: 1701, recordVideo: true,
    includeSourceControl: true, scenarioMode: 'fixed', precisionCapture: true, precisionTargetId: '', repeatCount: 1, candidates: [] };
  const snapshot = { projectPath: 'C:/Fixture', projectName: 'Fixture', connection: { connected: true }, ai: { available: true, authenticated: true, provider: 'codex', label: 'Codex' },
    catalog: { adapters: [{ id: 'fixture', sources: [{ guid: 'source', parameters, curves: [], supportedRequestVersions: [2], defaultRequest }] }] }, runs: [] };
  const api = {
    refresh: async () => JSON.parse(JSON.stringify(snapshot)),
    generateCandidates: async () => { throw new Error('not used'); },
    cancelGeneration: async () => ({ cancelled: true }),
    ...overrides,
  };
  const context = vm.createContext({
    window: { baekho: api, scrollTo() {} },
    document: { getElementById: get, createElement: tag => new Element(tag) },
    console, snapshot, CombatTuning: require('../renderer/tuning-contract.js'), async openReport() {}, stop() {}, videos: [], results: [],
  });
  const source = fs.readFileSync(path.join(__dirname, '../renderer/app.js'), 'utf8');
  const controller = source.slice(0, source.indexOf('// Report videos share'));
  const listeners = source.slice(source.indexOf("$('dismissMessage').addEventListener"), source.indexOf("$('compareCount').addEventListener"));
  vm.runInContext(controller + '\n' + listeners + '\napplySnapshot(snapshot);', context);
  return { $: get, api, run: code => vm.runInContext(code, context) };
}

const walk = element => [element, ...element.children.flatMap(walk)];
function rowsOf(card) {
  return walk(card).filter(item => item.className === 'parameter').map(row => {
    const range = row.children.find(item => item.className === 'parameter-range');
    return { name: row.children[0].children[0].textContent, value: row.children[1], baseline: range.children[0].textContent, delta: range.children[1].textContent };
  });
}

const SCENE_ERROR = "Error invoking remote method 'baekho:run': Error: 열린 씬을 저장한 뒤 실행하세요. 도구는 씬을 자동 저장하지 않습니다.";

test('errors lose the Electron remote-method prefix and unsaved scene errors become guidance', () => {
  const ui = setup();
  assert.equal(ui.run(`errorText(new Error(${JSON.stringify("Error invoking remote method 'baekho:exportPreset': Error: Unity 편집 모드에서 프리셋을 저장하세요.")}))`), 'Unity 편집 모드에서 프리셋을 저장하세요.');
  assert.equal(ui.run(`errorText(new Error(${JSON.stringify("Error invoking remote method 'baekho:refresh': TypeError: 값이 없습니다.")}))`), '값이 없습니다.');
  assert.equal(ui.run("errorText(new Error('평범한 오류'))"), '평범한 오류');
  assert.equal(ui.run("errorText('문자열 오류')"), '문자열 오류');
  const guide = ui.run(`errorText(new Error(${JSON.stringify(SCENE_ERROR)}))`);
  assert.match(guide, /^Unity에서 플레이어·적이 있는 게임 씬\(예: Game Scene\)을 열고 저장한 뒤 다시 실행하세요\./);
  assert.match(guide, /자동 저장하지 않습니다/);
  for (const english of ['The loaded combat scene must have exactly one active PlayerController.', 'The scene needs at least one active Enemy.',
    'The scene needs one CombatSettings with a valid element matchup table.', 'The loaded scene needs an active Ground collider.']) {
    const text = ui.run(`errorText(new Error(${JSON.stringify(`Error invoking remote method 'baekho:run': Error: ${english}`)}))`);
    assert.doesNotMatch(text, /[A-Za-z]{6,} [a-z]+ [a-z]+/, english);
    assert.match(text, /게임 씬/, english);
  }
});

test('a failed run shows the scene guidance in the message box without the Electron prefix', async () => {
  const ui = setup({ run: async () => { throw new Error(SCENE_ERROR); } });
  await ui.$('addManualCandidate').emit('click');
  assert.equal(ui.$('runExperiment').disabled, false);
  await ui.$('runExperiment').emit('click');
  const text = ui.$('messageText').textContent;
  assert.doesNotMatch(text, /Error invoking remote method|Error:/);
  assert.match(text, /게임 씬\(예: Game Scene\)을 열고 저장한 뒤 다시 실행하세요/);
  assert.equal(ui.$('message').classList.contains('error'), true);
});

test('a scene hint sits next to the run controls before candidates are made', () => {
  const html = fs.readFileSync(path.join(__dirname, '../renderer/index.html'), 'utf8');
  const foot = html.slice(html.indexOf('<footer class="card-foot">'), html.indexOf('</footer>', html.indexOf('<footer class="card-foot">')));
  assert.match(foot, /id="sceneHint"/);
  assert.ok(foot.indexOf('id="sceneHint"') < foot.indexOf('id="runExperiment"'));
  const hint = /id="sceneHint"[^>]*>([^<]+)</.exec(foot)[1];
  assert.match(hint, /게임 씬/);
  assert.match(hint, /원본값/);
  assert.ok(hint.length < 90, 'the hint stays short');
});

test('select fields show the current option name and changed or unchanged in words', async () => {
  const ui = setup();
  await ui.$('addManualCandidate').emit('click');
  const rows = rowsOf(ui.$('candidates').children[0]);
  const mode = rows.find(row => row.name === '적용 방식'), scope = rows.find(row => row.name === '정지 대상'), duration = rows.find(row => row.name === '지속 시간');
  assert.equal(mode.baseline, '현재 원본 유지');
  assert.equal(scope.baseline, '현재 공격자와 피격자');
  assert.equal(mode.delta, '동일');
  assert.doesNotMatch(mode.baseline + scope.baseline, /권장|[0-9]/);
  assert.equal(duration.baseline, '현재 0.1 · 권장 0.05–0.2', 'numeric fields keep their range');
  assert.equal(duration.delta, '동일');

  scope.value.value = '1'; await scope.value.emit('input');
  const edited = walk(ui.$('candidates').children[0]).filter(item => item.className === 'delta');
  assert.ok(edited.some(item => item.textContent === '변경됨'), 'an edited select field says 변경됨');
  assert.ok(edited.every(item => !/^[+-]?[0-9]/.test(item.textContent) && !/변경 [0-9-]/.test(item.textContent)), 'no numeric delta for select fields');

  duration.value.value = '0.15'; await duration.value.emit('input');
  const deltas = walk(ui.$('candidates').children[0]).filter(item => item.className === 'delta').map(item => item.textContent);
  assert.ok(deltas.includes('+0.05'), 'numeric fields still show the numeric change');
  assert.equal(ui.run("deltaText({ kind: 'enum', options: ['Inherit', 'Off'], baseline: 0 }, 1)"), '변경됨');
  assert.equal(ui.run("deltaText({ kind: 'enum', options: ['Inherit', 'Off'], baseline: 0 }, 0)"), '동일');
  assert.equal(ui.run("valueLabel({ kind: 'boolean' }, 1)"), '켜짐');
  assert.equal(ui.run("baselineText({ kind: 'boolean', baseline: 0, useSuggestedRange: true, suggestedMinimum: 0, suggestedMaximum: 1 })"), '현재 꺼짐');
});

test('every runner result status has a Korean name in the metrics table', () => {
  const ui = setup();
  const cases = { completed: '완료', failed: '실패', cancelled: '취소됨', interrupted: '중단됨', 'no-hits': '명중 없음', 'incomplete-hits': '일부만 명중',
    'conditions-mismatch': '조건 불일치', 'conditions-unavailable': '조건 확인 불가', running: '실행 중', incomplete: '미완료' };
  for (const [status, label] of Object.entries(cases)) {
    assert.equal(ui.run(`statusName(${JSON.stringify(status)})`), label, status);
    assert.equal(ui.run(`runStatus({ status: ${JSON.stringify(status)} })`), label, status);
  }
  assert.equal(ui.run('statusName(undefined)'), '결과 없음');
});

test('saving a preset says what the asset is and how to use it, and the note stays until closed', async () => {
  let saved;
  const ui = setup({ exportPreset: async value => { saved = value; return { assetPath: 'Assets/CombatPreset.asset', guid: 'g' }; } });
  await ui.$('addManualCandidate').emit('click');
  ui.$('editorCandidate').value = ui.run('state.request.candidates[0].id');
  await ui.$('exportEditorPreset').emit('click');
  assert.equal(saved.candidateId, ui.run('state.request.candidates[0].id'));
  const text = ui.$('messageText').textContent;
  assert.match(text, /Assets\/CombatPreset\.asset/);
  assert.match(text, /편집기 전용/);
  assert.match(text, /원본은 그대로/);
  assert.match(text, /원본 폼에 직접 옮기세요/);
  assert.equal(ui.$('message').classList.contains('error'), false);
  assert.equal(ui.$('message').classList.contains('sticky'), true);
  assert.match(ui.run("combinedSavedText(2, 'Assets/Form.asset')"), /원본 폼 자리에 이 파일을 지정하세요/);
  ui.run("message('다른 알림')");
  assert.equal(ui.$('message').classList.contains('sticky'), false, 'ordinary notes close themselves again');
});
