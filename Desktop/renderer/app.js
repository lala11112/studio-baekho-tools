'use strict';

const api = window.baekho;
const embedded = Boolean(window.location?.search && new URLSearchParams(window.location.search).get('embedded') === '1');
// The integrated host names the tool in its own header. The markup already
// places project, connection and recent runs; embedded mode only hides the
// standalone title.
if (embedded) document.body.classList.add('embedded');
const $ = id => document.getElementById(id);
const list = value => Array.isArray(value) ? value.filter(Boolean) : [];
const copy = value => JSON.parse(JSON.stringify(value));
const finite = value => typeof value === 'number' && Number.isFinite(value);
const fmt = value => finite(value) ? Number(value.toFixed(4)).toString() : '—';
// Unity serializes float32 values as doubles. Display meaningful precision
// without changing the original AI-generated request values.
const inputNumber = value => finite(value) ? Number(value.toPrecision(7)).toString() : '';
const node = (tag, value, className) => {
  const element = document.createElement(tag);
  if (value !== undefined) element.textContent = String(value ?? '');
  if (className) element.className = className;
  return element;
};
const option = (select, label, value) => { const item = node('option', label); item.value = value; select.append(item); };
const parameterName = spec => ({ 'Normal combo knockback': '일반 공격 넉백', 'Normal combo camera impulse': '타격 카메라 반응', 'Player hit stop': '플레이어 히트스톱', 'Hit stop': '히트스톱' })[spec.label] || spec.label || spec.id;
const unitName = spec => spec.unit === '× baseline' ? '기준 배율' : spec.unit === 'seconds' || spec.unit === 's' ? '초' : spec.unit || '';
const candidateName = (candidate, index = 0) => candidate?.label || candidate?.id || `후보 ${index + 1}`;
const actionIdOf = request => request?.actionId || 'normal-combo';
const actionName = id => ({ 'normal-combo': '일반 공격 전체 콤보', heavy: '강공격', skill: '스킬', ultimate: '궁극기' })[id] || (/^normal-\d+$/.test(id || '') ? `일반 공격 ${id.slice(7)}타` : id || '일반 공격 전체 콤보');
const compactSourceLabel = label => typeof label === 'string' ? label.split(' / Assets/')[0] : '';
function sourceActions(source) {
  return list(source?.actions).length ? list(source.actions) : source ? [{ ...source, id: 'normal-combo', label: '일반 공격 전체 콤보', available: !source.error, unavailableReason: source.error }] : [];
}
const state = {
  snapshot: null, catalog: { adapters: [] }, selection: null, request: null, source: null,
  busy: 0, refreshing: false, starting: false, cancelRequested: false,
  activeRunId: null, selectedRunId: null, reportBundle: null, reportSignature: '',
  reportLoading: false, reportGeneration: 0, view: 'setup', lastHistoryKey: '',
  wasRunning: false, projectGeneration: 0, generating: false, generationCancelled: false,
  navigationGeneration: 0,
  requestOrigin: 'draft', generatedSignature: '',
  selectedActions: [], actionDrafts: Object.create(null), actionPanels: new Map(), selectionControls: [],
};

// 토글 부품(칩·세그먼트)은 같은 입력칸을 채울 뿐이다. 값과 이벤트 흐름은 입력칸이 그대로 가진다.
const GOAL_PRESETS = [['묵직하게', '묵직하지만 콤보 흐름은 끊기지 않는 타격감'], ['경쾌하게', '가볍고 경쾌하게 빠르게 이어지는 타격감'], ['날카롭게', '짧고 날카롭게 꽂히는 선명한 타격감'], ['끊기지 않게', '멈춤 없이 부드럽게 이어지는 콤보 타격감'], ['강렬하게', '한 방 한 방이 크게 울리는 강렬한 타격감']];
const COUNT_PRESETS = [2, 4, 6, 8];
function presetButtons(group) { return group && typeof group.querySelectorAll === 'function' ? Array.from(group.querySelectorAll('button[data-value]')) : []; }
function syncPresetGroup(group, value) {
  for (const button of presetButtons(group)) button.setAttribute('aria-pressed', String(button.getAttribute('data-value') === String(value).trim()));
}
// '직접 입력' 칩: 프리셋과 다른 문구(직접 쓴 타격감)일 때 눌린 상태. 값은 바꾸지 않고 고급 설정의 입력칸을 연다.
function customGoal(value) { return !GOAL_PRESETS.some(([, phrase]) => phrase === String(value).trim()); }
function openGoalInput(details, field) { details.open = true; field.focus?.(); }
function syncPresets() {
  syncPresetGroup($('goalPresets'), $('goal').value);
  $('goalCustom').setAttribute('aria-pressed', String(customGoal($('goal').value)));
  syncPresetGroup($('countPresets'), $('candidateTotal').value);
  syncPresetGroup($('durationPresets'), $('duration').value);
}
function presetChoice(label, value, pressed, onChoose) {
  const button = node('button', label); button.type = 'button';
  button.setAttribute('data-value', String(value)); button.setAttribute('aria-pressed', String(pressed));
  button.addEventListener('click', () => onChoose(String(value)));
  return button;
}
function message(text, error = false) {
  $('messageText').textContent = text;
  $('message').classList.toggle('error', error);
  $('message').hidden = !text;
}
async function operation(action, options = {}) {
  state.busy++;
  updateControls();
  try { return await action(); }
  catch (error) { message(error?.message || String(error), true); return undefined; }
  finally { state.busy--; updateControls(); if (options.refresh) await refresh(); }
}
function showView(view) {
  const changed = state.view !== view;
  state.view = view;
  for (const name of ['setup', 'compare']) {
    const selected = name === view;
    $(`${name}Panel`).hidden = !selected;
    $(`${name}Tab`).classList.toggle('active', selected);
    $(`${name}Tab`).setAttribute('aria-selected', String(selected));
  }
  if (view === 'setup') stop();
  if (changed) window.scrollTo({ top: 0 });
  if (changed) updateControls();
}
function dateLabel(date, withTime = true) {
  const parsed = new Date(date);
  return Number.isFinite(parsed.getTime()) ? new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit', ...(withTime ? { hour: '2-digit', minute: '2-digit', hour12: false } : {}) }).format(parsed) : '날짜 정보 없음';
}
function runStatus(run) {
  const status = String(run.status || '').toLowerCase();
  if (status === 'incomplete') return '미완료';
  if (status === 'no-hits') return '명중 없음';
  if (status.includes('cancel')) return '취소됨';
  if (status.includes('fail') || status.includes('error')) return '오류';
  if (status.includes('run') || status.includes('progress')) return '실행 중';
  if (status.includes('complete') || status.includes('success')) return '완료';
  return run.completedCount >= run.candidateCount && run.candidateCount > 0 ? '완료' : run.status || '결과';
}
function running() { return state.starting || Boolean(state.snapshot?.connection?.running) || Boolean(state.activeRunId && state.wasRunning); }
function generating() { return state.generating || Boolean(state.snapshot?.ai?.generating); }
function locked() { const connection = state.snapshot?.connection; return state.busy > 0 || running() || generating() || Boolean(connection?.isPlaying || connection?.isCompiling); }
function generationSignature() { return JSON.stringify([state.request?.adapterId, state.request?.sourceGuid, actionIdOf(state.request), $('goal').value.trim(), Number($('candidateTotal').value)]); }
function requestReady() { return list(state.request?.candidates).length > 0 && state.generatedSignature === generationSignature(); }
function adapters() { return list(state.catalog?.adapters); }
function locate(request) {
  const adapter = adapters().find(item => item.id === request?.adapterId);
  const source = list(adapter?.sources).find(item => item.guid === request?.sourceGuid);
  const action = sourceActions(source).find(item => item.id === actionIdOf(request));
  return { adapter, source, action };
}
function currentAction() { return locate(state.selection).action; }
function currentParameters() { return list(currentAction()?.parameters); }
function reportTarget(bundle) {
  const report = bundle.report || {}, identity = { ...report, ...bundle.request }, target = locate(identity);
  return { ...target,
    actionLabel: report.actionLabel || target.action?.label || actionName(actionIdOf(identity)),
    sourceLabel: compactSourceLabel(report.sourceLabel || target.source?.label || identity.sourceGuid || '') };
}
function sourceError(source) { return list(source?.actions).length ? '' : source?.error; }
function actionAvailable() { const action = currentAction(); return Boolean(state.request && state.source && !sourceError(state.source) && action && action.available !== false && action.defaultRequest); }
function multiAction() { return state.selectedActions.length > 1; }
function clearActionDrafts() { state.selectedActions = []; state.actionDrafts = Object.create(null); }
function draftSignature(draft) { return JSON.stringify([draft.request?.adapterId, draft.request?.sourceGuid, actionIdOf(draft.request), draft.goal.trim(), Number(draft.count)]); }
function draftReady(draft) {
  const target = locate(draft?.request);
  return Boolean(draft && list(draft.request?.candidates).length && draft.generatedSignature === draftSignature(draft)
    && target.action?.available !== false && target.action?.defaultRequest && !sourceError(target.source));
}
function saveFocusedDraft() {
  if (!state.request || !state.selectedActions.includes(actionIdOf(state.request))) return;
  const id = actionIdOf(state.request), old = state.actionDrafts[id];
  state.actionDrafts[id] = Object.assign(old || {}, { request: state.request, requestOrigin: state.requestOrigin,
    generatedSignature: state.generatedSignature, goal: $('goal').value, count: Number($('candidateTotal').value),
    schema: old?.schema ?? JSON.stringify(currentAction()), candidateId: old?.candidateId || '' });
}
function focusAction(id) {
  saveFocusedDraft();
  const draft = state.actionDrafts[id];
  if (!draft) return;
  state.request = draft.request; state.selection = { adapterId: draft.request.adapterId, sourceGuid: draft.request.sourceGuid, actionId: id };
  state.requestOrigin = draft.requestOrigin; state.generatedSignature = draft.generatedSignature;
  $('goal').value = draft.goal; $('candidateTotal').value = draft.count;
  $('duration').value = draft.request.durationSeconds; $('seed').value = draft.request.seed; $('recordVideo').checked = draft.request.recordVideo;
  drawSelectors(); drawCandidates(); updateControls();
}
function actionConflict(ids) { return ids.includes('normal-combo') && ids.some(id => /^normal-\d+$/.test(id)); }
function toggleAction(id, selected) {
  if (locked()) return;
  saveFocusedDraft();
  const next = selected ? [...new Set([...state.selectedActions, id])] : state.selectedActions.filter(item => item !== id);
  if (next.length > 32) { message('한 번에 함께 저장할 동작은 최대 32개입니다.', true); drawActionSelection(); return; }
  if (actionConflict(next)) { message('전체 콤보와 개별 일반 공격은 함께 선택할 수 없습니다. 선택한 쪽을 먼저 해제하세요.', true); drawActionSelection(); return; }
  const action = sourceActions(state.source).find(item => item.id === id);
  if (selected && (!action?.defaultRequest || action.available === false)) { message(action?.unavailableReason || '아직 테스트할 수 없는 동작입니다.', true); drawActionSelection(); return; }
  if (selected && !state.actionDrafts[id]) {
    const conditions = state.request ? { durationSeconds: state.request.durationSeconds, seed: state.request.seed, recordVideo: state.request.recordVideo } : {};
    const request = { ...copy(action.defaultRequest), ...conditions, ...state.selection, actionId: id, candidates: [] };
    state.actionDrafts[id] = { request, requestOrigin: 'draft', generatedSignature: '', goal: '묵직하지만 콤보 흐름은 끊기지 않는 타격감', count: 4, schema: JSON.stringify(action), candidateId: '' };
  }
  state.selectedActions = next;
  if (!selected) delete state.actionDrafts[id];
  if (!next.length) {
    state.request = null; state.generatedSignature = ''; state.selection.actionId = '';
    drawSelectors(); drawCandidates(); drawActionPanels(); updateControls(); message('테스트할 동작을 선택하세요.'); return;
  }
  focusAction(next.includes(state.selection?.actionId) ? state.selection.actionId : next[0]);
  drawActionPanels(); message(''); updateControls();
}
// 전체 해제: 마지막 동작 칩을 끈 것과 같은 상태(선택 없음)로 돌아간다.
function clearActions() {
  if (locked() || !state.selectedActions.length) return;
  clearActionDrafts();
  state.request = null; state.generatedSignature = '';
  if (state.selection) state.selection.actionId = '';
  drawSelectors(); drawCandidates(); drawActionPanels(); updateControls(); message('테스트할 동작을 선택하세요.');
}
function drawActionSelection() {
  const host = $('actionSelection'); host.replaceChildren(); state.selectionControls = [];
  for (const action of sourceActions(state.source)) {
    const label = node('label', undefined, 'action-choice'), input = node('input'); input.type = 'checkbox'; input.checked = state.selectedActions.includes(action.id);
    input.setAttribute('data-action-id', action.id);
    input.setAttribute('aria-label', action.label || actionName(action.id));
    const available = action.available !== false && Boolean(action.defaultRequest);
    input.disabled = locked() || !available;
    label.title = available ? action.label || actionName(action.id) : action.unavailableReason || '준비가 필요한 동작입니다.';
    label.classList.toggle('selected', input.checked);
    // 전체 콤보 ↔ 개별 일반 공격: 지금 선택과 함께 고를 수 없는 칩은 흐리게 보이고 이유를 툴팁으로 알린다.
    const conflict = available && !input.checked && actionConflict([...state.selectedActions, action.id]);
    label.classList.toggle('conflict', conflict);
    if (conflict) label.title = '전체 콤보와 개별 공격은 함께 선택 불가 · 먼저 해제하세요';
    input.addEventListener('change', () => toggleAction(action.id, input.checked));
    label.append(input, node('span', `${action.label || actionName(action.id)}${available ? '' : ' · 준비 필요'}`)); host.append(label);
    state.selectionControls.push({ input, available });
  }
  if (!sourceActions(state.source).length) host.append(node('span', '선택할 동작 없음', 'fine-print'));
}
function combinedRequest() {
  saveFocusedDraft();
  if (!multiAction()) throw new Error('함께 저장할 동작을 두 개 이상 선택하세요.');
  const adapter = locate(state.selection).adapter;
  if (adapter?.supportsCombinedExport !== true) throw new Error('이 프로젝트 어댑터는 여러 동작을 하나의 SO로 저장하는 기능을 지원하지 않습니다. Unity 연결 패키지와 어댑터를 업데이트하세요.');
  if (actionConflict(state.selectedActions)) throw new Error('전체 콤보와 개별 일반 공격을 함께 저장할 수 없습니다.');
  const selections = state.selectedActions.map(id => {
    const draft = state.actionDrafts[id];
    if (!draftReady(draft)) throw new Error(`${actionName(id)}의 현재 목표에 맞춰 후보를 생성하세요.`);
    if (!list(draft.request.candidates).some(candidate => candidate.id === draft.candidateId)) throw new Error(`${actionName(id)}의 최종 후보를 선택하세요.`);
    if (draft.request.adapterId !== state.selection.adapterId || draft.request.sourceGuid !== state.selection.sourceGuid || actionIdOf(draft.request) !== id) throw new Error('같은 원본의 동작만 함께 저장할 수 있습니다.');
    return { request: copy(validate(draft.request)), candidateId: draft.candidateId };
  });
  return { schemaVersion: 1, adapterId: state.selection.adapterId, sourceGuid: state.selection.sourceGuid, selections };
}
function replaceRequest(request, origin = 'draft') {
  if (request && (request.adapterId !== state.selection?.adapterId || request.sourceGuid !== state.selection?.sourceGuid)) clearActionDrafts();
  state.request = request ? copy(request) : null;
  if (request) state.selection = { adapterId: request.adapterId, sourceGuid: request.sourceGuid, actionId: actionIdOf(request) };
  state.requestOrigin = origin;
  state.generatedSignature = origin === 'draft' ? '' : generationSignature();
  state.source = locate(state.selection).source || null;
  if (request) {
    const id = actionIdOf(request);
    if (!state.selectedActions.includes(id)) {
      if (actionConflict([...state.selectedActions, id])) clearActionDrafts();
      state.selectedActions.push(id);
    }
    const old = state.actionDrafts[id];
    state.actionDrafts[id] = { ...old, request: state.request, requestOrigin: origin, generatedSignature: state.generatedSignature,
      goal: $('goal').value, count: Number($('candidateTotal').value), schema: JSON.stringify(currentAction()), candidateId: '', runId: null };
  }
  drawSelectors();
  drawCandidates();
  $('duration').value = state.request?.durationSeconds ?? 10;
  $('seed').value = state.request?.seed ?? 1701;
  $('recordVideo').checked = state.request?.recordVideo ?? true;
  drawActionPanels();
  updateControls();
}
function chooseSource(adapterId, sourceGuid, actionId) {
  clearActionDrafts();
  const adapter = adapters().find(item => item.id === adapterId) || adapters()[0];
  const sources = list(adapter?.sources);
  const source = sources.find(item => item.guid === sourceGuid) || sources[0];
  const actions = sourceActions(source);
  const action = actions.find(item => item.id === actionId) || actions.find(item => item.available !== false && item.defaultRequest) || actions[0];
  // Selection must survive even when an adapter has no sources or an action
  // cannot yet create a request. Otherwise refresh silently picks adapter 0.
  state.selection = { adapterId: adapter?.id || '', sourceGuid: source?.guid || '', actionId: action?.id || '' };
  if (action?.defaultRequest) {
    replaceRequest({ ...action.defaultRequest, adapterId: adapter.id, sourceGuid: source.guid, actionId: action.id, candidates: [] });
  }
  else {
    replaceRequest(null);
  }
  message('');
}
function reconcileSelection(previousAction) {
  saveFocusedDraft();
  const { adapter, source, action } = locate(state.selection);
  if (!adapter || (state.selection?.sourceGuid && !source) || (!source && list(adapter.sources).length)
      || (!state.request && action?.defaultRequest)) {
    chooseSource(state.selection?.adapterId, state.selection?.sourceGuid, state.selection?.actionId);
    return;
  }
  state.source = source || null;
  for (const id of [...state.selectedActions]) {
    const draft = state.actionDrafts[id], current = sourceActions(source).find(item => item.id === id);
    if (!current) { state.selectedActions = state.selectedActions.filter(item => item !== id); delete state.actionDrafts[id]; continue; }
    const schema = JSON.stringify(current);
    if (draft && draft.schema !== schema) {
      draft.generatedSignature = ''; draft.candidateId = ''; draft.runId = null; draft.schema = schema;
      if (state.selection?.actionId === id) state.generatedSignature = '';
    }
  }
  if (!action && sourceActions(source).length) {
    if (state.selectedActions.length) { focusAction(state.selectedActions[0]); drawActionPanels(); }
    else chooseSource(state.selection?.adapterId, state.selection?.sourceGuid);
    return;
  }
  if (previousAction !== JSON.stringify(action)) {
    state.generatedSignature = '';
    drawCandidates();
  }
  drawSelectors();
  drawActionPanels();
}
function drawSelectors() {
  const all = adapters();
  const selectedAdapter = all.find(item => item.id === state.selection?.adapterId);
  $('adapter').replaceChildren();
  if (!all.length) option($('adapter'), '연결된 어댑터 없음', '');
  all.forEach(item => option($('adapter'), item.displayName || item.id, item.id));
  $('adapter').value = selectedAdapter?.id || '';
  $('source').replaceChildren();
  const sources = list(selectedAdapter?.sources);
  if (!sources.length) option($('source'), '사용 가능한 공격 데이터 없음', '');
  sources.forEach(item => option($('source'), item.label || item.guid, item.guid));
  $('source').value = state.source?.guid || '';
  $('action').replaceChildren();
  const actions = sourceActions(state.source), selectedAction = currentAction();
  if (!actions.length) option($('action'), '사용 가능한 동작 없음', '');
  actions.forEach(item => option($('action'), `${item.label || actionName(item.id)}${item.available === false ? ' · 준비 필요' : ''}`, item.id));
  $('action').value = selectedAction?.id || '';
  const connected = state.snapshot?.connection?.connected;
  $('sourceHelp').textContent = !connected ? 'Unity에서 프로젝트를 열고 연결 패키지를 확인하세요.'
    : selectedAdapter?.error || (!all.length ? '프로젝트 어댑터가 없습니다. 설치하거나 Example 어댑터로 시험하세요.'
      : !state.source ? '이 어댑터의 실험 데이터가 없습니다. Unity에서 만든 뒤 새로고침하세요.'
        : !actionAvailable() ? selectedAction?.unavailableReason || state.source.error || '이 동작을 프로젝트에서 찾을 수 없습니다. 새로고침하세요.'
          : `${selectedAction.label || actionName(selectedAction.id)} · 항목 ${currentParameters().length}개 · 복사본에 적용`);
  $('sourceHelp').classList.toggle('unavailable', Boolean(connected) && (!actionAvailable() || Boolean(selectedAdapter?.error)));
  $('adapterSetup').hidden = all.length > 0;
  drawActionSelection();
}
function drawCandidates() {
  const host = $('candidates');
  host.replaceChildren();
  $('editorCandidate').replaceChildren();
  const candidates = list(state.request?.candidates);
  host.classList.toggle('many-candidates', candidates.length > 4);
  $('candidateCount').textContent = `${candidates.length}개`;
  state.candidateActions = []; state.emptyAction = null;
  if (!candidates.length) {
    const empty = node('div', undefined, 'empty-state candidate-empty');
    // 빈 화면: 아이콘 + 짧은 말 + 할 일 하나(기존 버튼을 그대로 누른다 — 잠금·이벤트는 원래 버튼이 가진다)
    const target = state.source ? 'generateCandidates' : 'chooseProject';
    const go = node('button', state.source ? 'AI 후보 만들기' : '프로젝트 선택', state.source ? 'primary' : 'subtle'); go.type = 'button';
    go.addEventListener('click', () => { if (!$(target).disabled) $(target).click(); });
    state.emptyAction = { button: go, target };
    empty.append(node('span', '⌁', 'empty-icon'), node('h3', state.source ? '아직 후보가 없어요' : '프로젝트를 먼저 연결하세요'), go);
    host.append(empty);
    return;
  }
  const specs = currentParameters();
  candidates.forEach((candidate, index) => {
    option($('editorCandidate'), candidateName(candidate, index), candidate.id);
    // 후보 줄의 '프리셋 저장': 숨은 프리셋 칸에 이 후보를 넣고 그 저장 버튼을 누른다.
    const save = node('button', '프리셋 저장', 'subtle small candidate-action'); save.type = 'button';
    save.title = 'Unity 편집 모드에서만 가능 · 새 SO 에셋을 만듭니다';
    save.addEventListener('click', () => {
      if ($('exportEditorPreset').disabled) return;
      $('editorCandidate').value = candidate.id; $('editorCandidate').dispatchEvent(new Event('change'));
      $('exportEditorPreset').click();
    });
    state.candidateActions.push({ button: save, kind: 'preset' });
    host.append(candidateCard(candidate, index, specs, state.requestOrigin, save));
  });
  const selectedId = state.actionDrafts[state.selection?.actionId]?.candidateId;
  if (candidates.some(candidate => candidate.id === selectedId)) $('editorCandidate').value = selectedId;
}
function candidateCard(candidate, index, specs, origin, action) {
    const card = node('article', undefined, 'candidate-card');
    const head = node('div', undefined, 'candidate-head');
    const title = node('h3', candidateName(candidate, index), 'candidate-title');
    head.append(node('span', index + 1, 'candidate-letter'), title);
    head.append(node('span', origin === 'ai' ? 'AI 제안' : '불러온 후보', 'candidate-tag'));
    if (action) head.append(action);
    card.append(head);
    if (candidate.rationale) card.append(node('p', candidate.rationale, 'candidate-rationale'));
    const body = node('div', undefined, 'candidate-body');
    for (const spec of specs) {
      const parameter = list(candidate.values).find(value => value.id === spec.id);
      const label = node('div', undefined, 'parameter');
      label.title = `${spec.description || parameterName(spec)}\n허용 범위: ${spec.minimum}–${spec.maximum} ${unitName(spec)}`;
      const top = node('span', undefined, 'parameter-top');
      top.append(node('span', parameterName(spec)), node('span', unitName(spec), 'parameter-unit'));
      const value = node('output', inputNumber(parameter?.value) || '—', 'parameter-value');
      value.setAttribute('aria-label', `${candidateName(candidate, index)} ${parameterName(spec)}`);
      const range = node('span', undefined, 'parameter-range');
      const delta = node('span', '', 'delta');
      range.append(node('span', `현재 ${fmt(spec.baseline)}`), delta);
      const changed = finite(parameter?.value) && Math.abs(parameter.value - spec.baseline) > 0.000001;
      value.classList.toggle('changed', changed);
      delta.textContent = changed ? `${parameter.value > spec.baseline ? '+' : ''}${fmt(parameter.value - spec.baseline)}` : '동일';
      label.append(top, value, range); body.append(label);
    }
    card.append(body);
    return card;
}
function drawActionPanels() {
  const multi = multiAction();
  $('singleActionDesign').hidden = multi; $('multiActionDesign').hidden = !multi;
  $('singleActionLaunch').hidden = multi; $('singleActionPreset').hidden = multi; $('combinedPreset').hidden = !multi;
  const host = $('multiActionDesign'); host.replaceChildren(); state.actionPanels.clear();
  if (!multi) return;
  for (const id of state.selectedActions) {
    const draft = state.actionDrafts[id], action = locate(draft?.request).action;
    if (!draft) continue;
    const section = node('section', undefined, 'action-design panel'); section.setAttribute('data-action-id', id); section.setAttribute('aria-label', `${action?.label || actionName(id)} 후보 만들기`);
    const heading = node('div', undefined, 'action-design-heading');
    heading.append(node('h3', action?.label || actionName(id)), node('span', `${list(draft.request?.candidates).length}개 후보`, 'muted'));
    const row = node('div', undefined, 'ai-goal-row'), goalLabel = node('label', '타격감 직접 입력', 'field'), goal = node('textarea');
    goal.rows = 2; goal.maxLength = 4000; goal.value = draft.goal; goal.setAttribute('aria-label', `${action?.label || actionName(id)} 원하는 타격감`); goalLabel.append(goal);
    goal.setAttribute('data-control', 'goal');
    const countLabel = node('label', '후보 수 (2–12)', 'field exact-count'), count = node('input'); count.type = 'number'; count.min = 2; count.max = 12; count.step = 1; count.value = draft.count;
    count.setAttribute('aria-label', `${action?.label || actionName(id)} 후보 수`); count.title = '2–12개'; countLabel.append(count);
    count.setAttribute('data-control', 'count');
    const goalField = node('div', undefined, 'field goal-field'), goalChips = node('div', undefined, 'ui-chips goal-presets');
    goalChips.setAttribute('role', 'group'); goalChips.setAttribute('aria-label', `${action?.label || actionName(id)} 원하는 타격감`);
    const countField = node('div', undefined, 'field count-field'), countSeg = node('div', undefined, 'ui-seg');
    countSeg.setAttribute('role', 'group'); countSeg.setAttribute('aria-label', `${action?.label || actionName(id)} 후보 수`);
    const presets = [];
    GOAL_PRESETS.forEach(([label, phrase]) => { const button = presetChoice(label, phrase, draft.goal.trim() === phrase, value => { goal.value = value; changed(); }); presets.push(button); goalChips.append(button); });
    const goalCustom = node('button', '직접 입력', 'goal-custom'); goalCustom.type = 'button'; goalCustom.setAttribute('aria-pressed', String(customGoal(draft.goal)));
    goalCustom.addEventListener('click', () => openGoalInput(advanced, goal)); presets.push(goalCustom); goalChips.append(goalCustom);
    COUNT_PRESETS.forEach(value => { const button = presetChoice(String(value), value, Number(draft.count) === value, next => { count.value = next; changed(); }); presets.push(button); countSeg.append(button); });
    goalField.append(node('span', '타격감'), goalChips); countField.append(node('span', '후보 수'), countSeg); row.append(goalField, countField);
    const advanced = node('details', undefined, 'ui-advanced'), advancedBody = node('div', undefined, 'ui-advanced-body');
    advancedBody.append(goalLabel, countLabel); advanced.append(node('summary', '고급 설정'), advancedBody);
    const actions = node('div', undefined, 'ai-actions'), status = node('span', '', 'ai-status'), buttons = node('div', undefined, 'inline-actions');
    const cancel = node('button', '취소', 'danger-button small'), generate = node('button', 'AI 후보 만들기', 'primary small'); buttons.append(cancel, generate); actions.append(status, buttons);
    generate.setAttribute('data-control', 'generate');
    const candidates = node('div', undefined, 'candidates'); candidates.classList.toggle('many-candidates', list(draft.request.candidates).length > 4);
    // 후보 줄의 '최종 후보': 아래 '최종 후보' 칸과 같은 값을 바꾼다. 다시 누르면 선택 해제.
    const picks = [];
    list(draft.request.candidates).forEach((candidate, index) => {
      const pick = node('button', '최종 후보', 'subtle small candidate-action'); pick.type = 'button';
      pick.addEventListener('click', () => {
        const current = state.actionDrafts[id]; if (!current) return;
        current.candidateId = current.candidateId === candidate.id ? '' : candidate.id; winner.value = current.candidateId; updateControls();
      });
      picks.push({ button: pick, candidateId: candidate.id });
      candidates.append(candidateCard(candidate, index, list(action?.parameters), draft.requestOrigin, pick));
    });
    if (!list(draft.request.candidates).length) candidates.append(node('p', '아직 후보가 없어요', 'fine-print'));
    const hint = node('p', '', 'fine-print');
    const footer = node('div', undefined, 'action-design-footer'), winnerLabel = node('label', '최종 후보', 'field'), winner = node('select');
    option(winner, '최종 후보를 선택하세요', ''); list(draft.request.candidates).forEach((candidate, index) => option(winner, candidateName(candidate, index), candidate.id)); winner.value = draft.candidateId;
    winner.setAttribute('aria-label', `${action?.label || actionName(id)} 최종 후보`); winnerLabel.append(winner);
    winner.setAttribute('data-control', 'winner');
    const run = node('button', '비교 실행', 'subtle small'), resultsButton = node('button', '결과 보기', 'text-button'), saveJson = node('button', 'JSON 저장', 'text-button');
    run.setAttribute('data-control', 'run');
    footer.append(winnerLabel, run, resultsButton, saveJson); section.append(heading, row, actions, advanced, candidates, hint, footer); host.append(section);
    const changed = () => {
      const current = state.actionDrafts[id]; if (!current) return;
      current.goal = goal.value; current.count = Number(count.value); current.candidateId = ''; winner.value = '';
      if (state.selection?.actionId === id) { $('goal').value = goal.value; $('candidateTotal').value = count.value; }
      updateControls();
    };
    goal.addEventListener('input', changed); count.addEventListener('input', changed);
    generate.addEventListener('click', () => generateAction(id)); cancel.addEventListener('click', cancelCandidateGeneration);
    run.addEventListener('click', () => operation(() => runAction(id), { refresh: true }));
    resultsButton.addEventListener('click', () => operation(() => openReport(state.actionDrafts[id]?.runId)));
    saveJson.addEventListener('click', () => operation(async () => {
      focusAction(id);
      if (!requestReady()) throw new Error('현재 목표에 맞춰 이 동작의 후보를 생성하세요.');
      const result = await api.saveRequest(validate(state.request));
      if (result && !result.cancelled) message(`실험 JSON을 저장했습니다: ${result.path}`);
    }));
    winner.addEventListener('change', () => { if (state.actionDrafts[id]) state.actionDrafts[id].candidateId = winner.value; updateControls(); });
    state.actionPanels.set(id, { goal, count, generate, cancel, status, candidates, hint, winner, run, resultsButton, saveJson, presets, goalChips, countSeg, goalCustom, picks });
  }
}
function updateActionControls(disabled, connected, ai) {
  state.selectionControls.forEach(({ input, available }) => { input.disabled = disabled || !available; });
  for (const [id, controls] of state.actionPanels) {
    const draft = state.actionDrafts[id], action = locate(draft?.request).action;
    if (!draft) continue;
    const ready = draftReady(draft), count = Number(draft?.count), working = generating() && state.generatingActionId === id;
    const available = action?.available !== false && Boolean(action?.defaultRequest);
    controls.goal.disabled = controls.count.disabled = disabled;
    (controls.presets || []).forEach(button => { button.disabled = disabled; });
    syncPresetGroup(controls.goalChips, draft.goal); syncPresetGroup(controls.countSeg, draft.count);
    controls.goalCustom?.setAttribute('aria-pressed', String(customGoal(draft.goal)));
    controls.generate.disabled = disabled || !connected || !available || !ai.available || !ai.authenticated || !draft.goal.trim() || !Number.isInteger(count) || count < 2 || count > 12;
    controls.generate.textContent = working ? '만드는 중…' : list(draft.request.candidates).length ? '다시 만들기' : 'AI 후보 만들기';
    controls.cancel.hidden = !working; controls.cancel.disabled = !working || state.generationCancelled;
    controls.cancel.textContent = state.generationCancelled ? '취소 요청됨' : '취소';
    controls.status.textContent = working ? '후보 만드는 중' : !available ? action?.unavailableReason || '이 동작을 현재 테스트할 수 없습니다.' : ai.error || (ai.available && ai.authenticated ? 'AI 연결됨' : 'AI 연결·로그인 필요');
    controls.status.title = ai.label || '';
    const stale = list(draft.request.candidates).length > 0 && !ready;
    controls.candidates.classList.toggle('stale', stale); controls.hint.classList.toggle('stale-hint', stale);
    controls.hint.textContent = stale ? '조건이 바뀌었습니다. 후보를 다시 생성하세요.' : '';
    controls.winner.disabled = disabled || !ready; controls.winner.value = draft.candidateId;
    (controls.picks || []).forEach(({ button, candidateId }) => {
      const chosen = Boolean(draft.candidateId) && draft.candidateId === candidateId;
      button.disabled = disabled || !ready; button.textContent = chosen ? '✓ 최종 후보' : '최종 후보';
      button.setAttribute('aria-pressed', String(chosen)); button.classList.toggle('is-chosen', chosen);
    });
    controls.run.disabled = disabled || !connected || !ready;
    controls.saveJson.disabled = disabled || !ready;
    controls.resultsButton.hidden = !draft.runId; controls.resultsButton.disabled = disabled;
  }
  const count = state.selectedActions.length;
  if (multiAction()) $('candidateCount').textContent = `${count}개 동작`;
  $('jsonActionHelp').textContent = state.selection?.actionId ? `저장 대상: ${currentAction()?.label || actionName(state.selection.actionId)}` : '';
  const completed = state.selectedActions.filter(id => draftReady(state.actionDrafts[id]) && list(state.actionDrafts[id].request.candidates).some(candidate => candidate.id === state.actionDrafts[id].candidateId)).length;
  const supported = locate(state.selection).adapter?.supportsCombinedExport === true;
  $('combinedSummary').textContent = `${count}개 동작 중 ${completed}개 최종 후보 선택`;
  $('combinedHint').textContent = !supported ? '여러 동작 저장은 연결 패키지·어댑터 업데이트가 필요합니다.' : '';
  $('exportCombinedPreset').disabled = disabled || !connected || !multiAction() || completed !== count || !supported;
  $('cancelMultiRun').hidden = !multiAction() || !running(); $('cancelMultiRun').disabled = state.busy > 0 || state.starting || !connected || state.cancelRequested;
  $('cancelMultiRun').textContent = state.cancelRequested ? '취소 요청됨' : '실행 취소';
  $('clearActions').hidden = count < 2;
  // 결과 비교에서 '최종 후보로 선택'한 후보가 지금 고른 선호 후보면 그 자리에 '선택 취소'를 보인다.
  const adopted = multiAction() ? reportDraft() : null;
  const isAdopted = Boolean(adopted?.candidateId) && adopted.candidateId === $('winner').value;
  $('exportReportPreset').hidden = multiAction(); $('useReportCandidate').hidden = !multiAction() || isAdopted;
  $('useReportCandidate').disabled = disabled || !reportDraft() || !$('winner').value;
  $('unuseReportCandidate').hidden = !isAdopted; $('unuseReportCandidate').disabled = disabled;
}
function savedJudgment() {
  const judgment = state.reportBundle?.judgment, ids = list(state.reportBundle?.report?.results).map(result => result?.candidate?.id);
  return { candidateId: judgment?.selectedCandidateId && ids.includes(judgment.selectedCandidateId) ? judgment.selectedCandidateId : '',
    feedback: typeof judgment?.feedback === 'string' ? judgment.feedback : '' };
}
function judgmentChanged() {
  if (!state.reportBundle) return false;
  const saved = savedJudgment();
  return ($('winner').value || '') !== saved.candidateId || ($('feedback').value || '') !== saved.feedback;
}
function matchingCandidates(expected, recorded) {
  if (!Array.isArray(expected) || !Array.isArray(recorded) || expected.length !== recorded.length) return false;
  const uniqueIds = items => items.every(item => typeof item?.id === 'string') && new Set(items.map(item => item.id)).size === items.length;
  if (!uniqueIds(expected) || !uniqueIds(recorded)) return false;
  return expected.every(candidate => {
    const actual = recorded.find(item => item.id === candidate.id);
    if (!actual || (candidate.label ?? '') !== (actual.label ?? '') || (candidate.rationale ?? '') !== (actual.rationale ?? '')) return false;
    const values = candidate.values, applied = actual.values;
    if (!Array.isArray(values) || !Array.isArray(applied) || values.length !== applied.length || !uniqueIds(values) || !uniqueIds(applied)) return false;
    return values.every(value => {
      const result = applied.find(item => item.id === value.id);
      // Unity's request DTO stores float32 values and may reorder serialized
      // fields. Compare the actual runtime values rather than JSON spelling.
      return result && finite(value.value) && finite(result.value) && Math.fround(value.value) === Math.fround(result.value);
    });
  });
}
function reportDraft() {
  const request = state.reportBundle?.request, id = actionIdOf(request), draft = state.actionDrafts[id];
  return request && state.selectedActions.includes(id) && draftReady(draft) && request.adapterId === draft.request.adapterId && request.sourceGuid === draft.request.sourceGuid
    && matchingCandidates(draft.request.candidates, request.candidates) ? draft : null;
}
function validate(request) {
  // An unavailable selection intentionally has no draft request. Report its
  // setup problem when validating that draft; malformed imported objects must
  // still fail the schema check independently of the current selection.
  if (request === null && state.request === null) {
    const { adapter, source, action } = locate(state.selection);
    const reason = adapter?.error || sourceError(source)
      || (action && (action.available === false || !action.defaultRequest) ? action.unavailableReason || '아직 테스트할 수 없는 동작입니다.' : '');
    if (reason) throw new Error(reason);
  }
  if (!request || request.schemaVersion !== 1) throw new Error('지원하는 실험 JSON 형식(schemaVersion 1)이 아닙니다.');
  const { adapter, source, action } = locate(request);
  if (!adapter || !source) throw new Error('이 실험의 어댑터 또는 공격 데이터를 현재 프로젝트에서 찾을 수 없습니다. 해당 프로젝트에 연결한 뒤 불러오세요.');
  if (sourceError(source)) throw new Error(sourceError(source));
  if (!action) throw new Error('이 실험의 공격 또는 스킬을 현재 프로젝트에서 찾을 수 없습니다.');
  if (action.available === false || !action.defaultRequest) throw new Error(action.unavailableReason || '아직 테스트할 수 없는 동작입니다.');
  if (!finite(request.durationSeconds) || request.durationSeconds < 3 || request.durationSeconds > 60) throw new Error('후보당 실행 시간은 3–60초로 입력하세요.');
  if (!Number.isInteger(request.seed) || request.seed < -2147483648 || request.seed > 2147483647) throw new Error('난수 시드는 32비트 정수로 입력하세요.');
  if (typeof request.recordVideo !== 'boolean') throw new Error('영상 녹화 설정은 true 또는 false여야 합니다.');
  if (!Array.isArray(request.candidates) || request.candidates.length < 1 || request.candidates.length > 12) throw new Error('실험에는 후보 1–12개가 필요합니다.');
  const ids = new Set();
  const specs = list(action.parameters);
  if (!specs.length) throw new Error('이 공격의 조절 항목을 불러오지 못했습니다. 연결 정보를 새로고침하세요.');
  request.candidates.forEach((candidate, index) => {
    if (!candidate || typeof candidate.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(candidate.id) || ids.has(candidate.id)) throw new Error('후보 ID는 중복 없는 영문, 숫자, 밑줄, 하이픈 1–64자여야 합니다.');
    ids.add(candidate.id);
    if (!Array.isArray(candidate.values) || candidate.values.length !== specs.length) throw new Error(`${candidateName(candidate, index)}: 모든 조절 항목이 정확히 한 번씩 필요합니다.`);
    for (const spec of specs) {
      const values = candidate.values.filter(value => value?.id === spec.id);
      if (values.length !== 1 || !finite(values[0]?.value) || values[0].value < spec.minimum || values[0].value > spec.maximum) throw new Error(`${candidateName(candidate, index)}: ${parameterName(spec)} 값은 ${fmt(spec.minimum)}–${fmt(spec.maximum)} ${unitName(spec)} 범위여야 합니다.`);
    }
  });
  return request;
}
function updateControls() {
  saveFocusedDraft();
  const connection = state.snapshot?.connection || {};
  const ai = state.snapshot?.ai || {};
  const isRunning = running();
  const isGenerating = generating();
  const disabled = locked();
  const connected = Boolean(connection.connected);
  const ready = requestReady() && actionAvailable();
  const count = Number($('candidateTotal').value);
  const validGoal = $('goal').value.trim().length > 0 && Number.isInteger(count) && count >= 2 && count <= 12;
  // Keep cancellation reachable while disabling all other design inputs.
  $('designFields').disabled = false;
  $('designFields').querySelectorAll('input, select, textarea, button').forEach(control => { control.disabled = disabled; });
  $('chooseProject').disabled = state.busy > 0 || isGenerating || (connected && (isRunning || Boolean(connection.isPlaying)));
  $('runExperiment').disabled = disabled || !connected || !ready;
  $('cancelRun').hidden = !isRunning;
  $('cancelRun').disabled = state.busy > 0 || state.starting || !connected || state.cancelRequested;
  $('cancelRun').textContent = state.cancelRequested ? '취소 요청됨' : '취소';
  $('exportEditorPreset').disabled = disabled || !connected || !ready;
  $('editorCandidate').disabled = disabled || !ready;
  $('exportReportPreset').disabled = disabled || !connected || !state.reportBundle?.request || !$('winner').value;
  $('saveJudgment').disabled = state.busy > 0 || !state.selectedRunId;
  $('revertJudgment').hidden = !judgmentChanged(); $('revertJudgment').disabled = state.busy > 0;
  $('clearWinner').hidden = !$('winner').value; $('clearWinner').disabled = state.busy > 0;
  $('closeReport').disabled = state.busy > 0;
  // 결과 비교 화면에서도 진행 상태 옆에서 바로 취소할 수 있게 한다(실험 설계 화면은 각 단계의 취소 버튼을 쓴다).
  const liveRequested = isGenerating ? state.generationCancelled : state.cancelRequested;
  $('cancelLive').hidden = state.view !== 'compare' || !(isRunning || isGenerating);
  $('cancelLive').disabled = isGenerating ? state.generationCancelled : state.busy > 0 || state.starting || !connected || state.cancelRequested;
  $('cancelLive').textContent = liveRequested ? '취소 요청됨' : '취소';
  $('exportRequest').disabled = disabled || !ready;
  $('refreshCatalog').disabled = disabled || !connected;
  $('generateCandidates').disabled = disabled || !connected || !actionAvailable() || !validGoal || !ai.available || !ai.authenticated;
  $('generateCandidates').textContent = isGenerating ? '만드는 중…' : list(state.request?.candidates).length ? '다시 만들기' : 'AI 후보 만들기';
  $('cancelGeneration').hidden = !isGenerating;
  $('cancelGeneration').disabled = !isGenerating || state.generationCancelled;
  $('cancelGeneration').textContent = state.generationCancelled ? '취소 요청됨' : '취소';
  $('aiStatus').textContent = isGenerating ? '후보 만드는 중' : ai.error || (ai.available && ai.authenticated ? 'AI 연결됨' : ai.available ? 'AI 로그인 필요 · 로그인 후 새로고침' : 'AI 연결 안 됨 · 새로고침');
  $('aiStatus').title = ai.label || '';
  $('aiStatus').classList.toggle('ready', !isGenerating && !ai.error && Boolean(ai.available && ai.authenticated));
  syncPresets();
  $('aiStatus').classList.toggle('unavailable', !isGenerating && (!ai.available || !ai.authenticated));
  const stale = list(state.request?.candidates).length > 0 && !ready;
  $('candidates').classList.toggle('stale', stale);
  $('candidateHint').textContent = stale ? '조건이 바뀌어 아래 후보는 이전 제안입니다. 다시 생성하세요.' : '';
  $('candidateHint').classList.toggle('stale-hint', stale);
  const status = connection.isCompiling ? 'Unity 컴파일 중' : isRunning ? '실험 실행 중' : connection.isPlaying ? 'Unity 플레이 모드' : connected ? 'Unity 연결됨' : 'Unity 연결 대기';
  $('connectionLabel').textContent = status;
  $('connectionDot').className = 'status-dot ' + (connection.isCompiling || isRunning || connection.isPlaying ? 'busy' : connected ? 'connected' : connection.error ? 'error' : '');
  $('connectionLabel').title = connection.error || connection.unityVersion || '';
  $('liveStatus').textContent = isGenerating ? 'AI 후보 생성 중' : isRunning ? connection.status || '실험 준비 중' : connection.error ? '연결 확인 필요' : '';
  $('liveStatus').classList.toggle('running', isRunning || isGenerating);
  const candidates = list(state.request?.candidates);
  $('runSummary').textContent = isGenerating ? `후보 ${count}개 작성 중` : isRunning ? connection.status || '실험 준비 중' : stale ? '후보를 다시 생성하세요' : candidates.length ? `${candidates.length}개 후보 · 후보당 ${fmt(state.request.durationSeconds)}초` : state.source ? '먼저 AI 후보를 만드세요' : '프로젝트 연결 대기';
  $('runDetail').textContent = isGenerating ? '' : isRunning ? 'Unity에서 순서대로 플레이 중' : connection.isCompiling ? 'Unity 컴파일 후 실행 가능' : connection.isPlaying ? '플레이 모드 종료 후 실행하세요' : !connected ? 'Unity에서 프로젝트를 여세요' : !ready ? '' : `${state.request?.recordVideo ? '영상 + 이벤트' : '이벤트만'} 기록 · 씬 초기화`;
  $('footerConnection').textContent = connection.unityVersion ? `Unity ${connection.unityVersion}` : '';
  updateActionControls(disabled, connected, ai);
  // 후보 줄·빈 화면의 버튼은 원래 버튼과 같은 때에만 누를 수 있다.
  (state.candidateActions || []).forEach(({ button }) => { button.disabled = $('exportEditorPreset').disabled; });
  if (state.emptyAction) state.emptyAction.button.disabled = $(state.emptyAction.target).disabled;
  // 결과 카드 머리글의 상태 알약 + 단계 탭의 ✓
  const anyReady = multiAction() ? state.selectedActions.some(id => draftReady(state.actionDrafts[id])) : ready;
  const anyStale = multiAction() ? state.selectedActions.some(id => list(state.actionDrafts[id]?.request?.candidates).length && !draftReady(state.actionDrafts[id])) : stale;
  const [setupLabel, setupTone] = isGenerating || isRunning ? ['진행 중', 'busy'] : anyStale ? ['다시 만들기', 'warn'] : anyReady ? ['결과 확인', 'done'] : ['실행 전', 'idle'];
  $('setupState').textContent = setupLabel; $('setupState').setAttribute('data-tone', setupTone);
  const reportRunning = Boolean(state.selectedRunId) && state.selectedRunId === state.activeRunId && isRunning;
  $('reportState').textContent = reportRunning ? '진행 중' : '결과 확인'; $('reportState').setAttribute('data-tone', reportRunning ? 'busy' : 'done');
  $('setupTab').classList.toggle('done', anyReady);
  $('compareTab').classList.toggle('done', Boolean(state.reportBundle?.judgment?.selectedCandidateId));
}
function drawHistory() {
  const runs = list(state.snapshot?.runs);
  $('historyCount').textContent = runs.length;
  $('resultsBadge').textContent = runs.length;
  const key = JSON.stringify(runs) + state.selectedRunId;
  if (key === state.lastHistoryKey) return;
  state.lastHistoryKey = key;
  $('history').replaceChildren();
  if (!runs.length) { $('history').append(node('p', '아직 실험이 없어요', 'sidebar-empty')); return; }
  runs.forEach(run => {
    const button = node('button', undefined, 'history-item' + (run.id === state.selectedRunId ? ' active' : ''));
    const active = run.id === state.selectedRunId;
    button.title = active ? `${run.id} · 다시 누르면 선택 해제` : run.id;
    button.setAttribute('aria-pressed', String(active));
    button.append(node('span', dateLabel(run.startedUtc), 'history-name'));
    if (run.actionId) {
      const target = locate(run);
      const label = `${target.source?.label ? `${compactSourceLabel(target.source.label)} · ` : ''}${target.action?.label || actionName(run.actionId)}`;
      const action = node('span', label, 'history-action'); action.title = label; button.append(action);
    }
    const meta = node('span', undefined, 'history-meta');
    meta.append(node('span', `${run.completedCount ?? 0}/${run.candidateCount ?? 0}개 후보`), node('span', runStatus(run), 'history-status'));
    button.append(meta);
    // 선택된 실험을 다시 누르면 선택을 해제한다.
    button.addEventListener('click', () => { if (run.id === state.selectedRunId && state.reportBundle) closeReport(); else operation(() => openReport(run.id)); });
    $('history').append(button);
  });
}
function applySnapshot(snapshot) {
  if (!snapshot) return;
  const previousAction = JSON.stringify(currentAction());
  const catalogChanged = JSON.stringify(state.catalog) !== JSON.stringify(snapshot.catalog || state.catalog);
  const connectionChanged = state.snapshot?.connection?.connected !== snapshot.connection?.connected;
  const projectChanged = state.snapshot?.projectPath !== snapshot.projectPath;
  state.snapshot = snapshot;
  if (!state.generating && !snapshot.ai?.generating) state.generationCancelled = false;
  if (projectChanged) {
    state.projectGeneration++;
    state.request = null; state.source = null; state.selection = null; state.catalog = { adapters: [] };
    state.requestOrigin = 'draft'; state.generatedSignature = '';
    clearActionDrafts();
    state.activeRunId = null; state.selectedRunId = null; state.reportBundle = null; state.reportSignature = ''; state.wasRunning = false;
    state.reportGeneration++; state.lastHistoryKey = ''; state.cancelRequested = false;
    stop(); videos.forEach(video => { video.removeAttribute('src'); video.load(); });
    $('reportContent').hidden = true; $('compareEmpty').hidden = false;
    showView('setup');
  }
  $('projectName').textContent = snapshot.projectName || '프로젝트 없음';
  $('projectPath').textContent = snapshot.projectPath || '';
  $('projectPath').title = snapshot.projectPath || '';
  $('projectName').title = snapshot.projectPath || '';
  if (snapshot.catalog) state.catalog = snapshot.catalog;
  if (catalogChanged) state.lastHistoryKey = '';
  if (!state.selection || projectChanged || catalogChanged || connectionChanged) reconcileSelection(previousAction);
  if (snapshot.connection?.running && !state.activeRunId) {
    const directory = String(snapshot.connection.directory || '').replaceAll('\\', '/').split('/').pop();
    state.activeRunId = directory || list(snapshot.runs).find(run => runStatus(run) === '실행 중')?.id || null;
    state.wasRunning = true;
  }
  if (!snapshot.connection?.running && snapshot.connection?.connected && !state.starting) state.cancelRequested = false;
  drawHistory(); updateControls();
}
async function refresh() {
  if (state.refreshing || state.busy > 0 || !api) return;
  state.refreshing = true;
  const generation = state.projectGeneration;
  const navigationGeneration = state.navigationGeneration;
  try {
    const snapshot = await api.refresh();
    if (generation !== state.projectGeneration || navigationGeneration !== state.navigationGeneration) return;
    const previouslyRunning = state.wasRunning;
    applySnapshot(snapshot);
    const observedRunning = Boolean(snapshot?.connection?.running);
    const canConfirmCompletion = Boolean(snapshot?.connection?.connected) && !snapshot?.connection?.isCompiling;
    state.wasRunning = observedRunning || (previouslyRunning && !canConfirmCompletion);
    if (state.activeRunId && (state.wasRunning || previouslyRunning)) {
      if (!state.wasRunning || !state.selectedRunId || state.selectedRunId === state.activeRunId) {
        await openReport(state.activeRunId, { quiet: true, switchView: !state.wasRunning });
      }
    }
    if (previouslyRunning && !state.wasRunning) state.activeRunId = null;
    updateControls();
  } catch (error) {
    if (generation !== state.projectGeneration || navigationGeneration !== state.navigationGeneration) return;
    $('connectionLabel').textContent = '연결 확인 실패';
    $('connectionLabel').title = error?.message || String(error);
    $('connectionDot').className = 'status-dot error';
  } finally { state.refreshing = false; }
}

// Report videos share a logical timeline. Their media offsets are only applied
// for first-hit alignment; raw video comparison always begins at media time 0.
const videos = [], selectors = [], videoSlots = [];
let results = [], loaded = [], playing = false, playbackGeneration = 0, comparisonLimit = null;
function selected(index) { return selectors[index] ? results[Number(selectors[index].value)] : undefined; }
function selectedCandidateIds() { return selectors.map((select, index) => selected(index)?.candidate?.id).filter(Boolean); }
function updateAudioOptions() {
  const sound = $('sound'), previous = sound.value;
  sound.replaceChildren(); option(sound, '음소거', 'none');
  selectors.forEach((select, index) => option(sound, `${index + 1} · ${candidateName(selected(index)?.candidate, Number(select.value))}`, String(index)));
  sound.value = Array.from(sound.options).some(item => item.value === previous) ? previous : 'none';
  videos.forEach((video, index) => { video.muted = sound.value !== String(index); });
}
function paintAlignment() {
  const missing = selectors.some((select, index) => !finite(selected(index)?.metrics?.firstHitSeconds) || selected(index).metrics.firstHitSeconds < 0);
  $('playbackStatus').textContent = $('align').checked ? missing ? '첫 명중이 없는 후보는 영상 시작 기준' : '0초 = 추정 첫 명중' : '';
}
function drawVideoGrid(count, preferredIds = []) {
  stop();
  videos.forEach(video => { video.removeAttribute('src'); video.load(); });
  videos.length = 0; selectors.length = 0; videoSlots.length = 0; loaded = [];
  $('videoGrid').replaceChildren();
  const actualCount = Math.min(12, results.length, Math.max(0, count));
  $('videoGrid').classList.toggle('many-videos', actualCount > 4);
  $('videoGrid').classList.toggle('single-video', actualCount === 1);
  const chosen = new Set();
  for (let index = 0; index < actualCount; index++) {
    const card = node('article', undefined, 'video-card'), heading = node('div', undefined, 'video-heading');
    const select = node('select'), video = node('video'), stage = node('div', undefined, 'video-stage');
    const empty = node('span', '영상 없음', 'video-empty'), caption = node('p', '', 'video-caption');
    select.id = `selectCandidate${index + 1}`; select.setAttribute('aria-label', `${index + 1}번 비교 후보`);
    results.forEach((result, resultIndex) => option(select, candidateName(result.candidate, resultIndex), resultIndex));
    let selectedIndex = results.findIndex(result => result.candidate?.id === preferredIds[index]);
    if (selectedIndex < 0 || chosen.has(selectedIndex)) selectedIndex = results.findIndex((result, resultIndex) => !chosen.has(resultIndex));
    chosen.add(selectedIndex); select.value = String(selectedIndex);
    heading.append(node('span', index + 1, 'side-badge' + (index % 2 ? ' alt' : '')), select);
    video.id = `videoCandidate${index + 1}`; video.preload = 'metadata'; video.playsInline = true; video.muted = true;
    video.playbackRate = Number($('rate').value);
    stage.append(video, empty); card.append(heading, stage, caption); $('videoGrid').append(card);
    const slot = { video, select, empty, caption, selectedIndex };
    videos.push(video); selectors.push(select); videoSlots.push(slot); loaded.push(false);
    video.addEventListener('loadedmetadata', () => { if (videos[index] !== video || !video.getAttribute('src')) return; loaded[index] = true; empty.hidden = true; seekTo(bounds().min); paintPlayback(); });
    video.addEventListener('seeked', () => { if (videos[index] === video) paintPlayback(); });
    video.addEventListener('error', () => { if (videos[index] !== video || !video.getAttribute('src')) return; loaded[index] = false; stop(); empty.hidden = false; empty.textContent = '영상을 열 수 없습니다'; paintPlayback(); });
    video.addEventListener('ended', () => { if (videos[index] !== video) return; stop(); paintPlayback(); });
    select.addEventListener('change', () => {
      const next = Number(select.value), previous = slot.selectedIndex;
      const otherIndex = videoSlots.findIndex((other, otherSlotIndex) => otherSlotIndex !== index && Number(other.select.value) === next);
      if (otherIndex >= 0) { videoSlots[otherIndex].select.value = String(previous); videoSlots[otherIndex].selectedIndex = previous; loadVideo(otherIndex); }
      slot.selectedIndex = next; loadVideo(index); updateAudioOptions(); paintAlignment();
    });
  }
  videos.forEach((video, index) => loadVideo(index));
  updateAudioOptions(); paintAlignment(); paintPlayback();
  $('compareCountHelp').textContent = results.length ? `/ 전체 ${results.length}개` : '결과 대기 중';
}
function drawComparisonCount(preferredIds = []) {
  const countSelect = $('compareCount'), maximum = Math.min(12, results.length), minimum = Math.min(2, maximum);
  countSelect.replaceChildren();
  for (let count = minimum; count <= maximum && count > 0; count++) option(countSelect, `${count}개`, count);
  const count = Math.max(minimum, Math.min(maximum, comparisonLimit ?? maximum));
  countSelect.value = String(count); countSelect.disabled = maximum <= minimum;
  drawVideoGrid(count, preferredIds);
}
function offset(index) {
  const result = selected(index);
  const firstHit = result?.metrics?.firstHitSeconds;
  return $('align').checked && finite(firstHit) && firstHit >= 0 ? Math.max(0, firstHit + (finite(result.videoTimeOffsetSeconds) ? result.videoTimeOffsetSeconds : 0)) : 0;
}
function activeVideos() { return videos.map((video, index) => ({ video, index })).filter(item => loaded[item.index] && finite(item.video.duration) && item.video.duration > 0); }
function bounds() {
  const active = activeVideos();
  return active.length ? { min: Math.max(...active.map(item => -offset(item.index))), max: Math.min(...active.map(item => item.video.duration - offset(item.index))) } : { min: 0, max: 0 };
}
function logicalTime() { const first = activeVideos()[0]; return first ? first.video.currentTime - offset(first.index) : 0; }
function stop() { playing = false; playbackGeneration++; videos.forEach(video => video.pause()); $('play').textContent = '함께 재생'; }
function paintPlayback() {
  const range = bounds();
  const valid = activeVideos().length > 0 && range.max > range.min;
  $('seek').min = range.min; $('seek').max = Math.max(range.min + 0.001, range.max); $('seek').value = logicalTime();
  $('seek').disabled = !valid;
  for (const id of ['play', 'restart', 'previous', 'next']) $(id).disabled = !valid;
  $('position').textContent = valid ? `${logicalTime().toFixed(2)} / ${range.max.toFixed(2)} s` : '재생할 영상 없음';
}
function seekTo(value) {
  const range = bounds();
  if (range.max <= range.min) { paintPlayback(); return; }
  const time = Math.min(range.max, Math.max(range.min, value));
  activeVideos().forEach(({ video, index }) => { video.currentTime = Math.min(video.duration, Math.max(0, time + offset(index))); });
  paintPlayback();
}
function loadVideo(index) {
  stop(); loaded[index] = false;
  const video = videos[index], result = selected(index), slot = videoSlots[index];
  video.removeAttribute('src'); video.load();
  slot.empty.hidden = false;
  slot.empty.textContent = result?.videoUrl ? '영상 불러오는 중' : '이 후보의 녹화 영상이 없습니다';
  slot.caption.textContent = result?.status || '결과 없음';
  if (typeof result?.videoUrl === 'string' && result.videoUrl.startsWith('baekho-media:')) { video.src = result.videoUrl; video.load(); }
  video.playbackRate = Number($('rate').value);
  paintPlayback();
}
async function play() {
  if (playing) { stop(); return; }
  const range = bounds();
  if (logicalTime() >= range.max - 0.05) seekTo(range.min);
  const generation = ++playbackGeneration;
  try {
    await Promise.all(activeVideos().map(({ video }) => video.play()));
    if (generation !== playbackGeneration) { videos.forEach(video => video.pause()); return; }
    playing = activeVideos().length > 0; $('play').textContent = playing ? '일시 정지' : '함께 재생';
  } catch (error) { stop(); $('playbackStatus').textContent = `영상을 재생할 수 없습니다: ${error.message}`; }
}
function tick() {
  if (playing) {
    const time = logicalTime(), range = bounds();
    if (time >= range.max - 0.025) stop();
    else activeVideos().slice(1).forEach(({ video, index }) => { const expected = time + offset(index); if (Math.abs(video.currentTime - expected) > 0.12 && !video.seeking) video.currentTime = Math.min(video.duration, Math.max(0, expected)); });
    paintPlayback();
  }
  requestAnimationFrame(tick);
}
function drawTable(hostId, rows) {
  const table = node('table'), head = node('thead'), header = node('tr');
  header.append(node('th', '항목'));
  results.forEach((result, index) => header.append(node('th', candidateName(result.candidate, index))));
  head.append(header); table.append(head);
  const body = node('tbody');
  rows.forEach(row => { const tr = node('tr'); tr.append(node('td', row.label)); row.values.forEach((value, index) => tr.append(node('td', value, row.changed?.[index] ? 'changed' : ''))); body.append(tr); });
  table.append(body); $(hostId).replaceChildren(table);
}
function drawReport(bundle, preserveSelections = false) {
  const report = bundle.report;
  const selectedIds = preserveSelections ? selectedCandidateIds() : [];
  if (!preserveSelections) comparisonLimit = null;
  results = list(report.results);
  $('reportContent').hidden = false; $('compareEmpty').hidden = true;
  $('reportTitle').textContent = `${dateLabel(report.startedUtc)} 실험`;
  const target = reportTarget(bundle);
  const { actionLabel, sourceLabel } = target;
  // 실행 ID·시드는 화면에 늘 보이지 않게 숨긴 칸과 툴팁에만 둔다(복사·검색용 텍스트는 그대로 남는다).
  const reportIdentity = `${report.runId || bundle.runId} · Seed ${report.seed ?? '—'}`;
  $('reportMeta').replaceChildren(node('span', `${sourceLabel ? `${sourceLabel} · ` : ''}${actionLabel} · ${results.length}개 후보`), node('span', ` · ${reportIdentity}`, 'meta-detail'));
  $('reportMeta').title = reportIdentity;
  const winner = $('winner').value;
  drawComparisonCount(selectedIds);
  $('winner').replaceChildren(); option($('winner'), '후보 선택', '');
  results.forEach((result, index) => option($('winner'), candidateName(result.candidate, index), result.candidate?.id || ''));
  $('winner').value = results.some(result => result.candidate?.id === winner) ? winner : '';
  const definitions = [['상태', result => result.status || '대기'], ['공격 요청', result => fmt(result.metrics?.attackRequests)], ['명중 이벤트', result => fmt(result.metrics?.hits)], ['가한 피해', result => fmt(result.metrics?.damageDealt)], ['받은 피해', result => fmt(result.metrics?.damageTaken)], ['첫 명중 · 초', result => finite(result.metrics?.firstHitSeconds) && result.metrics.firstHitSeconds >= 0 ? fmt(result.metrics.firstHitSeconds) : '없음'], ['실행 시간 · 초', result => fmt(result.metrics?.elapsedSeconds)]];
  drawTable('metrics', definitions.map(([label, get]) => ({ label, values: results.map(get) })));
  const specs = target.action?.parameters || [];
  const ids = [...new Set(results.flatMap(result => [...list(result.candidate?.values), ...list(result.metrics?.appliedValues)].map(value => value.id).filter(Boolean)))];
  const tuningIds = new Set([...specs.map(spec => spec.id), ...results.flatMap(result => list(result.candidate?.values).map(value => value.id))]);
  const parameterRow = id => {
    const values = results.map(result => { const applied = list(result.metrics?.appliedValues).find(value => value.id === id), requested = list(result.candidate?.values).find(value => value.id === id); return { value: applied?.value ?? requested?.value, applied: Boolean(applied) }; });
    const spec = specs.find(item => item.id === id);
    return { label: spec ? parameterName(spec) : id, values: values.map(value => `${fmt(value.value)}${value.applied ? '' : ' (요청)'}`), changed: values.map(value => finite(value.value) && finite(values[0]?.value) && value.value !== values[0].value) };
  };
  drawTable('parameters', ids.filter(id => tuningIds.has(id)).map(parameterRow));
  const runtimeIds = ids.filter(id => !tuningIds.has(id));
  $('runtimeDetails').hidden = !runtimeIds.length;
  drawTable('runtimeParameters', runtimeIds.map(parameterRow));
  $('runNotes').replaceChildren();
  list(report.notes).forEach(note => $('runNotes').append(node('p', note)));
  results.forEach((result, index) => {
    $('runNotes').append(node('strong', candidateName(result.candidate, index)));
    const rationale = result.candidate?.rationale || list(bundle.request?.candidates).find(candidate => candidate.id === result.candidate?.id)?.rationale;
    if (rationale) $('runNotes').append(node('p', `${bundle.request?.generation ? 'AI 제안 이유 (실험 전 예상)' : '후보 설명'}: ${rationale}`));
    if (result.error) $('runNotes').append(node('p', result.error, 'run-note-error'));
    list(result.metrics?.notes).forEach(note => $('runNotes').append(node('p', note)));
    const events = list(result.metrics?.events);
    if (events.length) { const details = node('details'); details.append(node('summary', `전투 이벤트 ${events.length}개`), node('pre', events.map(event => `${fmt(event.realTime)}s real / ${fmt(event.gameTime)}s game · ${event.kind || ''} · ${event.detail || ''} · ${fmt(event.value)}`).join('\n'))); $('runNotes').append(details); }
  });
  updateControls();
}
async function openReport(runId, options = {}) {
  if (state.reportLoading) return;
  state.reportLoading = true;
  const generation = state.reportGeneration;
  try {
    const expectedProjectPath = options.projectPath ?? state.snapshot?.projectPath;
    const bundle = await api.loadReport(runId, expectedProjectPath);
    if (generation !== state.reportGeneration || !bundle?.report ||
        (options.navigationGeneration !== undefined && options.navigationGeneration !== state.navigationGeneration) ||
        (expectedProjectPath !== undefined && expectedProjectPath !== state.snapshot?.projectPath)) return;
    const switching = state.selectedRunId !== runId || !state.reportBundle;
    if (switching) { $('feedback').value = ''; $('winner').value = ''; $('runtimeDetails').open = false; }
    state.selectedRunId = runId;
    state.reportBundle = bundle;
    const signature = JSON.stringify(bundle.report);
    if (signature !== state.reportSignature) { state.reportSignature = signature; drawReport(bundle, !switching); }
    if (switching) {
      const judgment = bundle.judgment;
      $('feedback').value = typeof judgment?.feedback === 'string' ? judgment.feedback : '';
      $('winner').value = results.some(result => result.candidate?.id === judgment?.selectedCandidateId) ? judgment.selectedCandidateId : '';
      $('judgmentAdvanced').open = Boolean($('feedback').value);
      updateControls();
    }
    if (options.switchView !== false) showView('compare');
    drawHistory();
  } catch (error) { if (!options.quiet) throw error; }
  finally {
    state.reportLoading = false;
    if (pendingNavigation && !navigationBusy) void followNavigation(pendingNavigation);
  }
}
// 실험 선택 해제: 열려 있던 결과를 닫고 '최근 실험에서 고르세요' 상태로 돌아간다. 저장된 기록은 그대로다.
function closeReport() {
  state.reportGeneration++;
  state.selectedRunId = null; state.reportBundle = null; state.reportSignature = '';
  stop(); videos.forEach(video => { video.removeAttribute('src'); video.load(); });
  $('feedback').value = ''; $('winner').value = '';
  $('reportContent').hidden = true; $('compareEmpty').hidden = false;
  drawHistory(); updateControls();
}

// Host navigation opens the actual saved report without replacing experiment drafts.
// Initial navigation may arrive while bootstrap is still retrieving the catalog.
let pendingNavigation = null, navigationBusy = false;
async function followNavigation(target) {
  pendingNavigation = target;
  state.navigationGeneration = (state.navigationGeneration || 0) + 1;
  if (!state.snapshot || navigationBusy || state.reportLoading) return;
  navigationBusy = true;
  try {
    while (pendingNavigation) {
      const next = pendingNavigation; pendingNavigation = null;
      const navigationGeneration = state.navigationGeneration;
      await operation(async () => {
        // The shell can change the service's project while this retained renderer
        // is hidden. Synchronize it before opening a report; older polls must not
        // replace this snapshot and clear the newly opened report afterward.
        const snapshot = await api.refresh();
        if (navigationGeneration !== state.navigationGeneration) return;
        applySnapshot(snapshot);
        if (snapshot.projectPath !== next.projectPath)
          throw new Error('프로젝트가 변경되었습니다. 현재 프로젝트의 실험 기록을 다시 선택하세요.');
        if (next.runId) await openReport(next.runId, { projectPath: next.projectPath, navigationGeneration });
        else if (next.tab) showView(next.tab);
      });
    }
  } finally { navigationBusy = false; }
}

$('dismissMessage').addEventListener('click', () => message(''));
$('setupTab').addEventListener('click', () => showView('setup'));
$('compareTab').addEventListener('click', () => {
  showView('compare');
  if (!state.reportBundle) {
    const latest = list(state.snapshot?.runs)[0];
    if (latest) operation(() => openReport(latest.id));
  }
});
$('goSetup').addEventListener('click', () => showView('setup'));
for (const id of ['setupTab', 'compareTab']) $(id).addEventListener('keydown', event => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { const next = id === 'setupTab' ? 'compare' : 'setup'; showView(next); $(next + 'Tab').focus(); event.preventDefault(); } });
$('chooseProject').addEventListener('click', () => operation(async () => { const snapshot = await api.chooseProject(); if (snapshot) { applySnapshot(snapshot); message(''); } }));
$('adapter').addEventListener('change', () => chooseSource($('adapter').value));
$('source').addEventListener('change', () => chooseSource($('adapter').value, $('source').value));
$('action').addEventListener('change', () => chooseSource($('adapter').value, $('source').value, $('action').value));
$('goal').addEventListener('input', updateControls);
$('goalCustom').addEventListener('click', () => openGoalInput($('designAdvanced'), $('goal')));
$('clearActions').addEventListener('click', clearActions);
$('closeReport').addEventListener('click', () => { if (state.busy === 0) closeReport(); });
$('cancelLive').addEventListener('click', () => { if (generating()) cancelCandidateGeneration(); else if (running()) cancelExperiment(); });
$('candidateTotal').addEventListener('input', updateControls);
$('refreshCatalog').addEventListener('click', () => operation(async () => {
  const previousAction = JSON.stringify(currentAction());
  const [catalog, ai] = await Promise.all([api.describe(), api.aiStatus()]);
  state.catalog = catalog;
  if (state.snapshot) state.snapshot.ai = ai;
  reconcileSelection(previousAction);
  message('연결 정보를 새로 불러왔습니다.');
}));
$('generateCandidates').addEventListener('click', () => generateAction(state.selection?.actionId));
async function generateAction(id) {
  if (locked() || !state.actionDrafts[id]) return;
  focusAction(id);
  if (!actionAvailable()) return;
  const draft = state.actionDrafts[id], schema = draft.schema;
  const count = Number(draft.count), goal = draft.goal.trim();
  if (!goal || !Number.isInteger(count) || count < 2 || count > 12) { message('원하는 감각과 2–12개 사이의 후보 수를 입력하세요.', true); return; }
  const projectGeneration = state.projectGeneration;
  const signature = draftSignature(draft);
  const conditions = { durationSeconds: draft.request.durationSeconds, seed: draft.request.seed, recordVideo: draft.request.recordVideo };
  state.generating = true; state.generatingActionId = id; state.generationCancelled = false; updateControls(); message('');
  try {
    const generated = await api.generateCandidates({ adapterId: draft.request.adapterId, sourceGuid: draft.request.sourceGuid, actionId: id, goal, count });
    if (projectGeneration !== state.projectGeneration || state.generationCancelled || state.actionDrafts[id] !== draft) return;
    if (signature !== draftSignature(draft) || schema !== draft.schema) throw new Error('생성 중에 목표 또는 공격 데이터가 변경되었습니다. 새 목표로 다시 생성하세요.');
    if (generated?.candidates?.length !== count) throw new Error('AI가 요청한 개수의 후보를 반환하지 않았습니다. 다시 생성하세요.');
    if (generated.adapterId !== draft.request.adapterId || generated.sourceGuid !== draft.request.sourceGuid || actionIdOf(generated) !== id) throw new Error('AI 후보의 실험 대상이 현재 선택과 다릅니다. 다시 생성하세요.');
    const request = { ...generated, ...conditions };
    validate(request);
    if (state.selection?.actionId === id) replaceRequest(request, 'ai');
    else { Object.assign(draft, { request: copy(request), requestOrigin: 'ai', generatedSignature: signature, candidateId: '', runId: null }); drawActionPanels(); }
    message(`${locate(request).action?.label || actionName(id)}: 후보 ${count}개 생성 완료`);
  } catch (error) {
    message(state.generationCancelled ? 'AI 후보 생성을 취소했습니다.' : error?.message || String(error), !state.generationCancelled);
  } finally {
    state.generating = false; state.generatingActionId = null;
    if (state.snapshot?.ai) state.snapshot.ai.generating = false;
    if (state.generationCancelled) message('AI 후보 생성을 취소했습니다.');
    state.generationCancelled = false; updateControls(); await refresh();
  }
}
$('cancelGeneration').addEventListener('click', cancelCandidateGeneration);
async function cancelCandidateGeneration() {
  if (!generating() || state.generationCancelled) return;
  state.generationCancelled = true; updateControls();
  try { await api.cancelGeneration(); }
  catch (error) { state.generationCancelled = false; message(error?.message || String(error), true); updateControls(); }
}
function updateConditions(key, value) {
  if (state.request) state.request[key] = value;
  for (const draft of Object.values(state.actionDrafts)) if (draft.request) draft.request[key] = value;
  updateControls();
}
$('duration').addEventListener('input', () => updateConditions('durationSeconds', $('duration').value === '' ? NaN : Number($('duration').value)));
$('seed').addEventListener('input', () => updateConditions('seed', $('seed').value === '' ? NaN : Number($('seed').value)));
$('recordVideo').addEventListener('change', () => updateConditions('recordVideo', $('recordVideo').checked));
$('importRequest').addEventListener('click', () => operation(async () => {
  const request = await api.loadRequest();
  if (request) {
    validate(request);
    if (request.candidates.length < 2) throw new Error('비교 실험에는 후보가 2개 이상 필요합니다.');
    saveFocusedDraft();
    if (request.adapterId === state.selection?.adapterId && request.sourceGuid === state.selection?.sourceGuid && actionConflict([...state.selectedActions, actionIdOf(request)])) throw new Error('전체 콤보와 개별 일반 공격은 함께 선택할 수 없습니다. 충돌하는 동작을 해제한 뒤 불러오세요.');
    $('candidateTotal').value = request.candidates.length;
    if (typeof request.generation?.goal === 'string' && request.generation.goal.trim()) $('goal').value = request.generation.goal;
    replaceRequest(request, 'import'); message('실험 JSON을 불러왔습니다.');
    for (const key of ['durationSeconds', 'seed', 'recordVideo']) updateConditions(key, request[key]);
  }
}));
$('exportRequest').addEventListener('click', () => operation(async () => { const result = await api.saveRequest(validate(state.request)); if (result && !result.cancelled) message(`실험 JSON을 저장했습니다: ${result.path}`); }));
$('runExperiment').addEventListener('click', () => operation(() => runAction(state.selection?.actionId), { refresh: true }));
async function runAction(id) {
  if (!state.selectedActions.includes(id)) throw new Error('실행할 동작을 선택하세요.');
  focusAction(id);
  if (!requestReady()) throw new Error('현재 목표와 후보 수에 맞춰 AI 후보를 생성하세요.');
  const request = copy(validate(state.request));
  state.starting = true; state.cancelRequested = false; updateControls(); message('');
  try {
    const result = await api.run(request);
    if (state.actionDrafts[id]) state.actionDrafts[id].runId = result.runId;
    drawActionPanels();
    state.activeRunId = result.runId; state.wasRunning = true;
    if (state.snapshot) state.snapshot.connection = { ...state.snapshot.connection, running: true, status: '실험 시작 · Unity 준비 중' };
    message('실험을 시작했습니다. 완료되면 결과 비교가 열립니다.');
  } finally { state.starting = false; }
}
function cancelExperiment() { return operation(async () => { await api.cancel(); state.cancelRequested = true; message('취소를 요청했습니다. 현재 기록과 Unity 상태를 정리하는 동안 기다려주세요.'); }, { refresh: true }); }
$('cancelRun').addEventListener('click', cancelExperiment);
$('cancelMultiRun').addEventListener('click', () => operation(async () => { await api.cancel(); state.cancelRequested = true; message('취소를 요청했습니다. 현재 동작의 기록과 Unity 상태를 정리하는 동안 기다려주세요.'); }, { refresh: true }));
async function exportPreset(request, candidateId) {
  if (!candidateId) throw new Error('저장할 후보를 선택하세요.');
  const result = await api.exportPreset({ request: validate(request), candidateId });
  if (result && !result.cancelled) message(`새 프리셋을 저장했습니다: ${result.assetPath}`);
}
$('exportEditorPreset').addEventListener('click', () => operation(() => exportPreset(state.request, $('editorCandidate').value)));
$('editorCandidate').addEventListener('change', () => {
  const draft = state.actionDrafts[state.selection?.actionId];
  if (draft) draft.candidateId = $('editorCandidate').value;
  updateControls();
});
$('exportReportPreset').addEventListener('click', () => operation(() => exportPreset(state.reportBundle?.request, $('winner').value)));
$('exportCombinedPreset').addEventListener('click', () => operation(async () => {
  const result = await api.exportCombinedPreset({ request: combinedRequest() });
  if (result && !result.cancelled) message(`${state.selectedActions.length}개 동작의 선택 후보를 새 SO 하나에 저장했습니다: ${result.assetPath}`);
}));
$('useReportCandidate').addEventListener('click', () => {
  const draft = reportDraft(), candidateId = $('winner').value;
  if (!draft || !list(draft.request.candidates).some(candidate => candidate.id === candidateId)) { message('현재 생성된 후보와 일치하는 비교 결과에서 후보를 선택하세요.', true); return; }
  draft.candidateId = candidateId; drawActionPanels(); updateControls();
  message(`${locate(draft.request).action?.label || actionName(actionIdOf(draft.request))} 최종 후보 선택됨 · 나머지 동작도 고른 뒤 SO로 저장하세요.`);
});
$('winner').addEventListener('change', updateControls);
$('feedback').addEventListener('input', updateControls);
$('clearWinner').addEventListener('click', () => { $('winner').value = ''; updateControls(); });
// 취소: 마지막으로 저장한 선호 후보·메모로 되돌린다(화면 값만 바뀐다).
$('revertJudgment').addEventListener('click', () => { const saved = savedJudgment(); $('winner').value = saved.candidateId; $('feedback').value = saved.feedback; updateControls(); });
$('unuseReportCandidate').addEventListener('click', () => {
  const draft = reportDraft();
  if (!draft) return;
  draft.candidateId = ''; drawActionPanels(); updateControls();
  message(`${locate(draft.request).action?.label || actionName(actionIdOf(draft.request))} 최종 후보 선택을 취소했습니다.`);
});
$('saveJudgment').addEventListener('click', () => operation(async () => {
  const runId = state.selectedRunId, judgment = { selectedCandidateId: $('winner').value || null, feedback: $('feedback').value };
  const result = await api.saveJudgment({ runId, candidateId: judgment.selectedCandidateId, feedback: judgment.feedback });
  // 저장한 값이 새 기준이 된다('취소'는 이 값으로 되돌린다).
  if (state.reportBundle && state.selectedRunId === runId) state.reportBundle.judgment = { ...state.reportBundle.judgment, ...judgment };
  message(`판단 기록을 저장했습니다: ${result.path}`);
}));
$('revealRun').addEventListener('click', () => operation(() => api.revealRun(state.selectedRunId)));
$('compareCount').addEventListener('change', () => { comparisonLimit = Number($('compareCount').value); drawVideoGrid(comparisonLimit, selectedCandidateIds()); });
$('play').addEventListener('click', play);
$('restart').addEventListener('click', () => { stop(); seekTo(bounds().min); });
$('previous').addEventListener('click', () => { stop(); seekTo(logicalTime() - 1 / 60); });
$('next').addEventListener('click', () => { stop(); seekTo(logicalTime() + 1 / 60); });
$('seek').addEventListener('input', () => { stop(); seekTo(Number($('seek').value)); });
$('rate').addEventListener('change', () => videos.forEach(video => { video.playbackRate = Number($('rate').value); }));
$('sound').addEventListener('change', () => videos.forEach((video, index) => { video.muted = $('sound').value !== String(index); }));
$('align').addEventListener('change', () => {
  stop(); seekTo(bounds().min);
  paintAlignment();
});
// 칩·세그먼트 → 기존 입력칸에 값을 넣고 그 입력칸의 원래 이벤트를 그대로 보낸다.
for (const [groupId, inputId, eventName] of [['goalPresets', 'goal', 'input'], ['countPresets', 'candidateTotal', 'input'], ['durationPresets', 'duration', 'input'], ['ratePresets', 'rate', 'change']]) {
  $(groupId).addEventListener('click', event => {
    const button = event.target.closest('button[data-value]');
    if (!button || button.disabled) return;
    $(inputId).value = button.getAttribute('data-value');
    $(inputId).dispatchEvent(new Event(eventName, { bubbles: true }));
    syncPresets(); syncPresetGroup($('ratePresets'), $('rate').value);
  });
}

paintPlayback();
requestAnimationFrame(tick);
if (api) {
  api.onNavigate?.(target => { void followNavigation(target); });
  api.onVisibility?.(visible => { if (!visible) stop(); });
  operation(async () => {
    applySnapshot(await api.bootstrap());
    if (pendingNavigation) await followNavigation(pendingNavigation);
  }).finally(() => { setInterval(refresh, 1500); });
} else {
  message('데스크톱 연결을 찾을 수 없습니다. Baekho Studio 앱에서 이 화면을 실행하세요.', true);
  updateControls();
}

// ---------- 앱 메뉴: 화면의 <select>를 앱 모양 목록으로 보여 준다 ----------
// <select>는 DOM에 그대로 남는다(값·change 이벤트·잠금·테스트). 메뉴에서 고르면 그 <select>에 값을 넣고 'change'를 보낸다.
// 다시 그려지는 <select>(옵션 교체·새 칸)는 MutationObserver로 따라가고, 코드가 바꾼 값은 짧은 주기로 맞춘다.
(() => {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
  const menus = new Map();
  let open = null;
  const chevron = '<svg class="ui-menu-chevron" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const labelOf = select => select.getAttribute('aria-label') || select.closest('.field, label')?.querySelector('.field-label, label, span')?.textContent?.trim() || '';
  function enhance(select) {
    if (menus.has(select) || select.multiple || select.getAttribute('data-menu') === 'off' || select.classList.contains('ui-hidden-select')) return;
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'ui-menu-button';
    button.setAttribute('aria-haspopup', 'listbox'); button.setAttribute('aria-expanded', 'false');
    button.innerHTML = '<span class="ui-menu-text"></span>' + chevron;
    select.classList.add('ui-hidden-select', 'ui-menu-source'); select.tabIndex = -1; select.setAttribute('aria-hidden', 'true');
    select.after(button);
    button.addEventListener('click', () => { if (open?.select === select) close(); else show(select); });
    menus.set(select, { button, text: button.firstChild, signature: '' });
    sync(select);
  }
  function sync(select) {
    const menu = menus.get(select);
    if (!menu) return;
    const chosen = select.options[select.selectedIndex];
    const label = chosen ? chosen.textContent : '';
    const disabled = select.disabled || !select.options.length;
    if (menu.button.disabled !== disabled) menu.button.disabled = disabled;
    const signature = [label, select.options.length, select.value].join('|');
    if (signature !== menu.signature) {
      menu.signature = signature;
      menu.text.textContent = label; menu.button.title = label;
      menu.button.classList.toggle('is-placeholder', !select.value || select.value === 'none');
      menu.button.setAttribute('aria-label', [labelOf(select), label].filter(Boolean).join(' · '));
    }
    if (open?.select === select && disabled) close();
  }
  function place(panel, button) {
    const rect = button.getBoundingClientRect(), gap = 6, margin = 12;
    panel.style.minWidth = `${Math.round(rect.width)}px`;
    const below = window.innerHeight - rect.bottom - gap - margin, above = rect.top - gap - margin;
    const height = Math.min(panel.scrollHeight, 360), downward = below >= Math.min(height, 200) || below >= above;
    panel.style.maxHeight = `${Math.max(120, Math.min(360, downward ? below : above))}px`;
    panel.style.top = downward ? `${Math.round(rect.bottom + gap)}px` : '';
    panel.style.bottom = downward ? '' : `${Math.round(window.innerHeight - rect.top + gap)}px`;
    const width = Math.max(rect.width, panel.offsetWidth);
    panel.style.left = `${Math.round(Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin)))}px`;
  }
  function show(select) {
    close();
    const menu = menus.get(select);
    if (!menu || menu.button.disabled) return;
    const panel = document.createElement('div');
    panel.className = 'ui-menu'; panel.setAttribute('role', 'listbox');
    const name = labelOf(select); if (name) panel.setAttribute('aria-label', name);
    let current = null;
    for (const item of select.options) {
      const choice = document.createElement('button');
      choice.type = 'button'; choice.className = 'ui-menu-item'; choice.setAttribute('role', 'option');
      const selected = item.value === select.value;
      choice.setAttribute('aria-selected', String(selected)); choice.disabled = item.disabled;
      choice.innerHTML = '<span class="ui-menu-check" aria-hidden="true">✓</span><span class="ui-menu-item-text"></span>';
      choice.lastChild.textContent = item.textContent; choice.title = item.textContent;
      choice.addEventListener('click', () => {
        if (item.disabled || select.disabled) return;
        close();
        if (select.value !== item.value) { select.value = item.value; select.dispatchEvent(new Event('change', { bubbles: true })); }
        sync(select); menu.button.focus({ preventScroll: true });
      });
      if (selected) current = choice;
      panel.append(choice);
    }
    document.body.append(panel);
    place(panel, menu.button);
    open = { select, panel };
    menu.button.setAttribute('aria-expanded', 'true'); menu.button.classList.add('is-open');
    (current || panel.querySelector('.ui-menu-item:not(:disabled)'))?.focus({ preventScroll: true });
    current?.scrollIntoView({ block: 'nearest' });
  }
  function close() {
    if (!open) return;
    const menu = menus.get(open.select);
    open.panel.remove();
    if (menu) { menu.button.setAttribute('aria-expanded', 'false'); menu.button.classList.remove('is-open'); }
    open = null;
  }
  function scan() {
    for (const select of document.querySelectorAll('select')) enhance(select);
    for (const [select, menu] of menus) {
      if (!select.isConnected) { menu.button.remove(); menus.delete(select); if (open?.select === select) { open.panel.remove(); open = null; } continue; }
      if (menu.button.previousElementSibling !== select) select.after(menu.button);
      sync(select);
    }
  }
  let queued = false;
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; scan(); }); } };
  new MutationObserver(queue).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['disabled'] });
  document.addEventListener('pointerdown', event => { if (open && !open.panel.contains(event.target) && !menus.get(open.select)?.button.contains(event.target)) close(); }, true);
  document.addEventListener('keydown', event => { if (open && event.key === 'Escape') { const button = menus.get(open.select)?.button; close(); button?.focus(); } });
  window.addEventListener('resize', close);
  document.addEventListener('scroll', event => { if (open && !open.panel.contains(event.target)) close(); }, true);
  document.addEventListener('change', event => { if (menus.has(event.target)) sync(event.target); }, true);
  setInterval(() => { for (const select of menus.keys()) sync(select); }, 250);
  scan();
})();

// 알림 카드: 오류가 아닌 알림은 6초 뒤 스스로 닫힌다(닫기 버튼을 누른 것과 같다). 오류는 직접 닫을 때까지 남는다.
(() => {
  const box = document.getElementById('message'), text = document.getElementById('messageText'), dismiss = document.getElementById('dismissMessage');
  if (!box || !text || !dismiss || typeof MutationObserver === 'undefined') return;
  let timer = 0, shown = '';
  const schedule = () => {
    clearTimeout(timer);
    if (box.hidden || box.classList.contains('error')) return;
    shown = text.textContent;
    timer = setTimeout(() => { if (!box.hidden && !box.classList.contains('error') && text.textContent === shown) dismiss.click(); }, 6000);
  };
  new MutationObserver(schedule).observe(box, { attributes: true, attributeFilter: ['hidden', 'class'], childList: true, subtree: true, characterData: true });
})();
