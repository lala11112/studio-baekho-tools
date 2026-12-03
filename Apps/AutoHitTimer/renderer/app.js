'use strict';

(() => {
  const api = window.autoHitTimer;
  const embedded = new URLSearchParams(window.location.search).get('embedded') === '1';
  document.documentElement.classList.toggle('embedded', embedded);
  if (embedded) document.title = '타격 타이밍 · 백호툴';
  const $ = id => document.getElementById(id);
  // Unity lists the kept and removed hits by their index; the screen counts them.
  const mappingCount = value => Array.isArray(value) ? value.length : Number.isFinite(Number(value)) ? Number(value) : 0;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const number = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
  const seconds = value => number(value).toFixed(3);
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const AI_ENGINES = { codex: 'Codex', claude: 'Claude' };
  const statusLabels = { draft: '분석 대기', capturing: '동작 촬영 중', analyzing: 'AI 분석 중', review: '검토 필요', failed: '작업 실패', cancelled: '취소됨', saved: '저장 완료' };
  let state = { projectPath: '', connection: {}, ai: {}, actors: [], sources: [], targets: [], groups: [], jobs: [], settings: {} };
  let searchResults = [];
  let searchSelection = new Set();
  let searchMessage = '';
  let searchGeneration = 0;
  let searchPending = false;
  let searchCancelPending = false;
  let searchFailed = false;
  let searchResultMode = '';
  let searchDetails = '';
  let currentTab = 'hits';
  let currentStep = 'jobs';
  let selectedWindowId = null;
  let currentTime = 0;
  let playing = false;
  let lastPlaybackTime = 0;
  let animationRequest = 0;
  let lastJobId = null;
  let lastPreviewKey = '';
  let preview = null;
  let previewJobId = null;
  let previewFingerprint = '';
  let overrideFields = [];
  let timeSettingsContext = '';
  let timeSettingsOpen = false;
  let pendingOperations = 0;
  let localNotice = null;
  let dismissedNotice = '';
  let weaponPicked = false;
  let autoWeaponId = '';
  let autoWeaponPending = false;
  let drag = null;
  let navigationGeneration = 0;
  let stateRevision = 0;

  const projectIdentity = value => String(value || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const job = () => (state.jobs || []).find(item => item.id === state.selectedJobId) || null;
  const duration = item => Math.max(0, number(item?.duration, number(item?.clip?.length)));
  const windows = item => Array.isArray(item?.windows) ? item.windows : [];
  const busyJob = item => ['capturing', 'analyzing'].includes(item?.status);
  const lockedJob = item => busyJob(item) || Boolean(item?.pendingSave);
  const statusLabel = item => item?.pendingSave ? '저장 결과 확인 중' : statusLabels[item?.status] || item?.status || '분석 대기';
  const analysisActive = () => (state.jobs || []).some(busyJob);
  const connectionReady = () => Boolean(state.connection?.ready);
  const searchActive = () => searchPending || Boolean(state.search?.busy);
  const searchContext = () => JSON.stringify([state.projectPath, state.actorId || state.settings?.actorId || '']);
  const canAnalyze = () => connectionReady() && Boolean(state.ai?.available) && state.ai?.authenticated !== false && !analysisActive() && !searchActive();
  const targetFor = item => (state.targets || []).find(target => target.sourceGuid === item?.sourceGuid && target.actionPath === (item?.mode === 'register' ? item?.templatePath : item?.actionPath));
  const targetIdentity = item => JSON.stringify([item?.sourceGuid, item?.mode, item?.group, item?.mode === 'register' ? item?.templatePath : item?.actionPath]);
  const sameClip = (left, right) => left && right && left.guid === right.guid && String(left.localId) === String(right.localId);
  const timingPaths = { comboTransition: 'Execution.ComboTransitionTime', actionEnd: 'Execution.Duration' };
  const timingLabels = { comboTransition: '다음 콤보 전환', actionEnd: '공격 종료' };
  const timingEnabled = () => state.capabilities?.attackTiming === true;
  const UPDATE_STEPS = ['1단계 ‘Unity 연동 업데이트’', 'Unity 창 클릭 (새로고침·컴파일 기다리기)', '‘새로고침’'];
  const selectedActor = () => (state.actors || []).find(item => String(item.id) === String(state.actorId || state.settings?.actorId || '')) || null;
  // An update is needed only when Unity answered for a chosen character without the timing feature.
  // No character (an empty scene) or no connection is not a reason to update.
  // capabilities is {} while a refresh is still asking, so only an explicit 'false' counts.
  const integrationUpdateNeeded = () => connectionReady() && Boolean(selectedActor()) && state.capabilities?.attackTiming === false;
  function timingBlockedReason() {
    if (timingEnabled()) return '';
    if (!connectionReady()) return 'Unity에 연결하면 편집할 수 있어요.';
    if (!(state.actors || []).length) return 'Unity에서 캐릭터가 있는 게임 씬을 연 다음 ‘새로고침’을 누르세요.';
    if (!selectedActor()) return '1단계에서 미리보기 캐릭터를 고르세요.';
    return '';
  }
  // 무기 자동 선택: 작업 이름·상태·경로에 폼(불·물·나무·쇠·흙)이 보이면 그 폼 무기를 미리 고른다.
  const FORMS = [['fire', '불'], ['water', '물'], ['wood', '나무'], ['iron', '쇠', '금'], ['earth', '흙']];
  const words = text => String(text || '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9가-힣]+/).filter(Boolean);
  function formsIn(text) {
    const found = new Set();
    for (const word of words(text)) for (const [english, ...korean] of FORMS)
      if (word === english || korean.some(name => word === name || word === name + '폼' || word === name + '속성')) found.add(english);
    return found;
  }
  function jobForm(item) {
    for (const text of [[item?.clip?.stateName, item?.clip?.name].join(' '), item?.clip?.path]) {
      const found = formsIn(text);
      if (found.size === 1) return [...found][0];
      if (found.size > 1) return '';
    }
    return '';
  }
  function formWeaponId(item, weapons) {
    // Games often keep only the current form's weapon switched on, so a hidden weapon of the attack's form counts too.
    const active = (weapons || []).filter(weapon => weapon.active !== false);
    const form = jobForm(item);
    if ((weapons || []).length < 2 || !form) return '';
    for (const pool of [active, weapons]) {
      const matches = pool.filter(weapon => formsIn(weapon.label || weapon.name).has(form));
      if (matches.length === 1) return String(matches[0].id);
      if (matches.length > 1) return '';
    }
    return '';
  }
  /** The weapon to preselect for the selected job, or null when the current choice must stay. */
  function autoWeaponChoice() {
    const selected = job(), current = String(state.settings?.weaponId || '');
    if (weaponPicked || !selected || selected.contextKey || lockedJob(selected) || !connectionReady()) return null;
    if (current && current !== autoWeaponId) return null;
    const next = formWeaponId(selected, selectedActor()?.weapons);
    return next === current ? null : next;
  }
  const comboApplicable = item => item?.mode === 'register' ? item.group === 'combo' : targetFor(item)?.group === 'combo';
  const lastHitEnd = item => Math.max(0, ...windows(item).map(hit => number(hit.end)));
  function timingValue(item, kind) {
    const explicit = item?.timeOverrides?.find(value => value.path === timingPaths[kind]);
    if (explicit) return explicit.value;
    const target = targetFor(item);
    if (kind === 'actionEnd') return item?.mode !== 'register' && sameClip(target?.currentClip, item?.clip) ? number(target.duration, duration(item)) : duration(item);
    return number(target?.timeSettings?.find(value => value.path === timingPaths[kind])?.value);
  }
  function timingError(item, kind, value = timingValue(item, kind), proposed = {}) {
    const end = proposed.actionEnd ?? timingValue(item, 'actionEnd');
    if (!Number.isFinite(value)) return '시간을 숫자로 입력하세요.';
    if (kind === 'actionEnd') {
      if (value <= 0 || value > duration(item) + .00001) return `0초 초과, ${seconds(duration(item))}초 이내로 설정하세요.`;
      if (value + .00001 < lastHitEnd(item)) return '공격 종료가 마지막 히트 종료보다 빠릅니다.';
      if (comboApplicable(item) && (proposed.comboTransition ?? timingValue(item, 'comboTransition')) > value + .00001) return '콤보 전환보다 늦거나 같은 시간에 종료해야 합니다.';
    } else if (value < 0 || value > end + .00001) return '콤보 전환은 0초 이상, 공격 종료 이내로 설정하세요.';
    return '';
  }
  function suggestionError(item, kind, proposed = {}) {
    const suggestion = item?.timingSuggestions?.[kind];
    if (!timingEnabled()) return integrationUpdateNeeded() ? 'Unity 연동을 업데이트하세요.' : timingBlockedReason() || 'Unity 목록을 새로고침하세요.';
    if (kind === 'comboTransition' && !comboApplicable(item)) return '일반 콤보 공격에서 적용할 수 있습니다.';
    if (!suggestion || suggestion.time == null || !Number.isFinite(suggestion.time)) return 'AI가 시점을 제안하지 못했습니다.';
    if (suggestion.uncertain) return '불확실한 제안입니다. 프레임을 보고 직접 설정하세요.';
    if (kind === 'comboTransition' && suggestion.time + .00001 < lastHitEnd(item)) return '마지막 히트보다 빠른 제안입니다. 직접 검토하세요.';
    return timingError(item, kind, suggestion.time, proposed);
  }
  function suggestedValues(item) {
    const values = {};
    for (const kind of Object.keys(timingPaths)) if ((kind !== 'comboTransition' || comboApplicable(item)) && Number.isFinite(item?.timingSuggestions?.[kind]?.time)) values[kind] = item.timingSuggestions[kind].time;
    return values;
  }
  function timingOverrides(item, values) {
    const paths = Object.keys(values).map(kind => timingPaths[kind]);
    return [...(item.timeOverrides || []).filter(value => !paths.includes(value.path)), ...Object.entries(values).map(([kind, value]) => ({ path: timingPaths[kind], value }))];
  }
  // 저장은 촬영할 때와 같은 인물·무기에서만 된다(컨트롤러와 같은 규칙).
  const otherContext = item => Boolean(item?.contextKey) && item.contextKey !== [state.actorId, state.settings?.weaponId || '', state.settings?.weaponBone || ''].join('|');
  const fingerprint = item => JSON.stringify([state.actorId, state.settings?.weaponId, state.settings?.weaponBone, item?.windows, item?.reviewed, item?.sourceGuid, item?.actionPath, item?.mode, item?.group, item?.templatePath, item?.copy, item?.outputFolder, item?.timeOverrides]);
  const option = (value, label, selected, disabled = false) => `<option value="${esc(value)}"${String(value) === String(selected ?? '') ? ' selected' : ''}${disabled ? ' disabled' : ''}>${esc(label)}</option>`;
  const emptyInspector = message => `<div class="inspector-empty" title="${esc(message)}"><span class="empty-icon" aria-hidden="true">▤</span><h3>선택한 작업 없음</h3><button type="button" class="button primary" data-go-step="jobs">작업 고르기</button></div>`;
  const stageIcon = '<div class="stage-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 3l12 12M19 3 7 15M14.5 17.5l3-3M9.5 17.5l-3-3M17 17l3 3M7 17l-3 3"></path></svg></div>';

  const noticeText = notice => typeof notice === 'string' ? notice : notice?.message || notice?.text || '';

  function showNotice(message, kind = 'info') {
    localNotice = message ? { message, kind } : null;
    renderNotice();
  }

  // 사람이 다음 일로 넘어가면 안내·완료 알림은 닫는다. 오류는 닫기를 누를 때까지 남는다.
  function moveOn() {
    if (localNotice && localNotice.kind !== 'error') { localNotice = null; renderNotice(); }
  }

  function renderNotice() {
    const shared = noticeText(state.notice) && noticeText(state.notice) !== dismissedNotice ? state.notice : null;
    const notice = localNotice || shared;
    const message = noticeText(notice);
    $('notice').hidden = !message;
    $('notice').className = `notice ${esc(notice?.kind || notice?.type || '')}`;
    $('notice').innerHTML = message ? `<span>${esc(message)}</span><button type="button" class="icon-button" id="dismiss-notice" aria-label="알림 닫기">×</button>` : '';
  }

  function acceptState(next) {
    if (!next || !Array.isArray(next.jobs)) return;
    const previous = job();
    const projectChanged = projectIdentity(state.projectPath) !== projectIdentity(next.projectPath);
    stateRevision++;
    const previousTarget = targetFor(previous);
    const previousSearchContext = searchContext();
    state = { ...state, ...next };
    if (!noticeText(state.notice)) dismissedNotice = '';
    if (projectChanged) { weaponPicked = false; autoWeaponId = ''; }
    if (previousSearchContext !== searchContext()) resetSearch();
    const selected = job();
    if (!projectChanged && previous?.pendingSave && selected?.id === previous.id && !selected.pendingSave && selected.status === 'saved') localNotice = { message: 'Unity 저장 결과를 확인했습니다. 저장된 에셋을 확인하세요.', kind: 'success' };
    if (selected?.pendingSave) preview = null;
    if (previous?.id === selected?.id && (targetIdentity(previous) !== targetIdentity(selected) || previousTarget?.snapshot !== targetFor(selected)?.snapshot)) overrideFields = [];
    const selectionChanged = projectChanged || lastJobId !== (selected?.id || null);
    if (selectionChanged) {
      stopPlayback();
      currentTime = 0;
      selectedWindowId = windows(selected)[0]?.id || null;
      lastJobId = selected?.id || null;
      lastPreviewKey = '';
      preview = null;
      previewJobId = null;
      overrideFields = [];
      timeSettingsContext = '';
      timeSettingsOpen = false;
      drag = null;
    }
    if (projectChanged) {
      searchGeneration++;
      searchResults = [];
      searchSelection.clear();
      searchMessage = '';
      $('animation-query').value = '';
      renderSearch();
    }
    if (preview && (previewJobId !== selected?.id || previewFingerprint !== fingerprint(selected))) preview = null;
    if (selectedWindowId && !windows(selected).some(window => window.id === selectedWindowId)) selectedWindowId = windows(selected)[0]?.id || null;
    currentTime = clamp(currentTime, 0, duration(selected));
    render({ preserveDraft: !selectionChanged });
    pickFormWeapon();
  }

  async function pickFormWeapon() {
    const weaponId = autoWeaponChoice();
    if (weaponId === null || autoWeaponPending || pendingOperations || state.busy || analysisActive() || searchActive()) return;
    autoWeaponPending = true;
    autoWeaponId = weaponId;
    try { await api.updateSettings({ weaponId }); }
    catch (error) { autoWeaponId = ''; weaponPicked = true; showNotice(`무기 자동 선택 실패: ${error?.message || String(error)}`, 'error'); }
    finally { autoWeaponPending = false; }
    await refreshState();
  }

  async function refreshState() {
    if (!api) return;
    const generation = navigationGeneration;
    const revision = stateRevision;
    const next = await api.getState();
    if (generation === navigationGeneration && revision === stateRevision) acceptState(next);
  }

  async function followNavigation(request) {
    if (!request || typeof request.projectPath !== 'string' ||
      (request.tab !== undefined && !['hits', 'save'].includes(request.tab)) ||
      (request.jobId !== undefined && (typeof request.jobId !== 'string' || !request.jobId))) return;
    const generation = ++navigationGeneration;
    const revision = stateRevision;
    try {
      const next = await api.getState();
      if (generation !== navigationGeneration) return;
      // The service selects the requested job before publishing navigation. A newer
      // state event is authoritative if this read finishes after another change.
      if (revision === stateRevision) acceptState(next);
      if (projectIdentity(state.projectPath) !== projectIdentity(request.projectPath)) {
        showNotice('프로젝트가 변경되어 이전 결과를 열 수 없습니다. 현재 프로젝트에서 다시 선택하세요.', 'error');
        return;
      }
      if (request.jobId && (state.selectedJobId !== request.jobId || job()?.id !== request.jobId)) {
        showNotice('선택한 작업이 변경되어 결과를 열 수 없습니다. 작업 목록에서 다시 선택하세요.', 'error');
        return;
      }
      const tab = request.tab || (request.jobId ? 'hits' : null);
      if (tab) switchTab(tab);
    } catch (error) {
      if (generation === navigationGeneration) showNotice(`작업을 불러오지 못했습니다: ${error?.message || String(error)}`, 'error');
    }
  }

  async function run(label, action, refresh = true) {
    pendingOperations++;
    renderButtons();
    try {
      const result = await action();
      if (refresh) await refreshState();
      return result;
    } catch (error) {
      showNotice(`${label}: ${error?.message || String(error)}`, 'error');
      return undefined;
    } finally {
      pendingOperations--;
      renderButtons();
      if (!pendingOperations) pickFormWeapon();
    }
  }

  function render({ preserveDraft = true } = {}) {
    const focused = document.activeElement;
    const focusId = focused?.id;
    const selection = focused && typeof focused.selectionStart === 'number' ? [focused.selectionStart, focused.selectionEnd] : null;
    const draft = preserveDraft && focused?.matches('input:not([type="checkbox"]), textarea') ? focused.value : undefined;
    renderNotice();
    renderProject();
    renderSearch();
    renderJobs();
    renderStage();
    renderHits();
    renderSave();
    renderFooter();
    renderButtons();
    if (draft !== undefined && focusId && $(focusId)) $(focusId).value = draft;
    if (focusId && $(focusId) && document.activeElement !== $(focusId)) {
      $(focusId).focus({ preventScroll: true });
      if (selection && typeof $(focusId).setSelectionRange === 'function') {
        try { $(focusId).setSelectionRange(...selection); } catch { /* Number/select controls do not support ranges. */ }
      }
    }
  }

  function renderProject() {
    const ready = connectionReady();
    const aiReady = state.ai?.available && state.ai?.authenticated !== false;
    // 엔진 선택 UI 없음: 분석·검색은 Claude Code로, Claude가 없거나 로그아웃이면 자동으로 Codex로 실행한다.
    // 상태 알약에 그 결과를 말로 적는다(예: 'Claude 연결됨', 'Claude 없음 · Codex로 실행').
    const engine = AI_ENGINES[state.ai?.provider] || 'AI';
    const aiText = state.ai?.label || (!state.ai?.available ? `${engine} 연결 필요` : state.ai?.authenticated === false ? `${engine} 로그인 필요` : `${engine} 준비됨`);
    $('status-chips').innerHTML = `<span class="status-chip ${ready ? 'ready' : 'warn'}" title="${esc(ready ? `Unity ${state.connection?.unityVersion || ''}`.trim() : state.connection?.message)}"><span class="dot"></span>${ready ? 'Unity 연결됨' : 'Unity 연결 대기'}</span><span id="ai-status-chip" class="status-chip ${aiReady ? 'ready' : 'warn'}" title="${esc(state.ai?.error || state.ai?.label || aiText)}"><span class="dot"></span>${esc(aiText)}</span>`;
    $('select-project').innerHTML = `<span aria-hidden="true">▱</span> ${state.projectPath ? '프로젝트 변경' : 'Unity 프로젝트 열기'}`;
    $('select-project').classList.toggle('primary', !state.projectPath);
    const projectName = String(state.projectPath || '').replace(/[\\/]$/, '').split(/[\\/]/).pop();
    $('project-detail').innerHTML = state.projectPath
      ? `<div class="project-title" title="${esc(state.projectPath)}"><span aria-hidden="true">◇</span><span>${esc(projectName)}</span></div><div class="project-path" title="${esc(state.projectPath)}">${esc(state.projectPath)}</div>${!ready ? `<p class="project-issue">${esc(state.connection?.message || 'Unity에서 프로젝트를 열어 주세요.')}</p>` : ''}${integrationControl(ready)}`
      : '';
    const actors = state.actors || [];
    const actorHint = ready && !actors.length ? '<p id="actor-empty-hint" class="field-note actor-hint">Unity에서 캐릭터가 있는 게임 씬을 열면 목록이 나와요. 연 다음 ‘새로고침’을 누르세요.</p>' : '';
    const actorId = state.actorId || state.settings?.actorId || '';
    const actor = actors.find(item => String(item.id) === String(actorId));
    const weapons = actor?.weapons || [];
    const actorAdvancedOpen = Boolean($('actor-advanced')?.open);
    $('actor-settings').innerHTML = state.projectPath ? `<div class="field"><label for="actor-select">미리보기 캐릭터</label><select id="actor-select" ${!ready ? 'disabled' : ''}>${option('', actors.length ? '캐릭터 선택' : '사용 가능한 캐릭터 없음', actorId)}${actors.map(item => option(item.id, item.label || item.name || item.path, actorId)).join('')}</select>${actorHint}</div>${weapons.length ? `<div class="field"><label for="weapon-select">미리보기 무기</label><select id="weapon-select">${option('', '기존 활성 무기 전체', state.settings?.weaponId)}${weapons.map(item => option(item.id, item.label || item.name, state.settings?.weaponId)).join('')}</select></div><details id="actor-advanced" class="ui-advanced"${actorAdvancedOpen ? ' open' : ''}><summary>고급 설정</summary><div class="ui-advanced-body"><div class="field"><label for="weapon-bone">부착 본</label><input id="weapon-bone" value="${esc(state.settings?.weaponBone || '')}" placeholder="기본 부착 위치"></div></div></details>` : ''}` : '';
    $('connection-detail').textContent = ready ? `Unity ${state.connection?.unityVersion || ''} · ${projectName}` : state.connection?.message || 'Unity 에디터 연결 대기';
  }

  // Unity 연동 버튼: 연결이 안 되면 설치/복구, 업데이트가 필요할 때만 눈에 띄게, 그 밖에는 접어 둔다.
  function integrationControl(ready) {
    if (!ready) return '<div class="project-actions"><button id="install-integration" class="button">Unity 연동 설치 / 복구</button></div>';
    if (integrationUpdateNeeded()) return '<p id="integration-update-hint" class="project-issue">저장하려면 Unity 연동 업데이트가 필요해요.</p><div class="project-actions"><button id="install-integration" class="button">Unity 연동 업데이트</button></div>';
    const open = Boolean($('integration-advanced')?.open);
    return `<details id="integration-advanced" class="ui-advanced integration-advanced"${open ? ' open' : ''}><summary>Unity 연동</summary><div class="ui-advanced-body"><p class="field-note">앱이 업데이트를 요청할 때만 누르세요.</p><button id="install-integration" class="text-button" title="앱이 요청할 때만 누르세요">Unity 연동 업데이트</button></div></details>`;
  }

  function resetSearch(message = '') {
    searchGeneration++;
    searchResults = [];
    searchSelection.clear();
    searchMessage = message;
    searchDetails = '';
    searchResultMode = '';
    searchFailed = false;
    searchPending = false;
  }

  function renderSearch() {
    const semantic = $('search-mode').value === 'semantic';
    const active = searchActive();
    $('animation-query-label').textContent = semantic ? '찾고 싶은 동작을 자연어로 설명하세요' : '애니메이션 이름, Animator 상태 또는 경로 검색';
    $('animation-query').placeholder = semantic ? '예: 앞으로 돌진하며 검을 두 번 휘두르는 공격' : '클립 이름, 상태 또는 경로';
    $('search-button').textContent = semantic ? 'AI로 찾기' : '이름 검색';
    for (const button of document.querySelectorAll('#search-mode-seg [data-search-mode]')) button.setAttribute('aria-pressed', String(button.dataset.searchMode === $('search-mode').value));
    $('search-help').textContent = semantic ? 'AI가 클립 이름·상태·경로로 후보를 추천합니다. 실제 동작은 추가 후 미리보기로 확인하세요.' : '클립 이름·Animator 상태·경로로 검색합니다. AI 연결 없이 쓸 수 있습니다.';
    $('search-progress').hidden = !active;
    $('search-progress').textContent = searchCancelPending ? '검색을 취소하고 있습니다…' : state.search?.progressText || '애니메이션 후보를 찾고 있습니다…';
    $('search-form').setAttribute('aria-busy', String(active));
    const container = $('search-results');
    container.hidden = !searchMessage && !searchResults.length;
    const locked = active || pendingOperations > 0 || !connectionReady();
    // 결과 목록 위 한 줄: [n개 선택 · 전체 해제] … [지우기] — 지우기는 검색 전(가져오기 전) 상태로 되돌린다.
    const toolbar = `<div class="search-results-head"><span class="search-pick-count">${searchResults.length ? searchSelection.size ? `${searchSelection.size}개 선택` : `${searchResults.length}개` : ''}</span>${searchSelection.size ? `<button id="clear-search-selection" type="button" class="text-button clear-button" ${locked ? 'disabled' : ''}>전체 해제</button>` : ''}<button id="clear-search-results" type="button" class="text-button clear-button" title="검색 결과 지우기" ${active ? 'disabled' : ''}>지우기</button></div>`;
    container.innerHTML = toolbar + `${searchMessage ? `<p class="search-summary${searchFailed ? ' search-error' : ''}" role="status">${esc(searchMessage)}</p>` : ''}${searchDetails ? `<p class="search-details">${esc(searchDetails)}</p>` : ''}${searchFailed && semantic ? '<button id="use-name-search" type="button" class="text-button">이름으로 검색하기</button>' : ''}` + searchResults.map((clip, index) => `<label class="search-result"><input type="checkbox" data-result="${index}" ${searchSelection.has(index) ? 'checked' : ''} ${locked ? 'disabled' : ''}><span class="result-info"><span class="result-name">${searchResultMode === 'semantic' ? `<span class="result-rank">추천 ${index + 1}</span> ` : ''}${esc(clip.name)}</span>${clip.searchReason ? `<span class="result-reason">${esc(clip.searchReason)}</span>` : ''}<span class="result-meta" title="${esc(clip.path)}">${esc(clip.stateName ? `상태 ${clip.stateName} · ` : '')}${seconds(clip.length)} s${clip.compatible === false ? `<br><span class="result-warning">${esc(clip.reason || '자동 적용 제한')}</span>` : ''}</span></span></label>`).join('') + (searchResults.length ? `<button id="add-search-results" class="button full-width" ${!searchSelection.size || locked ? 'disabled' : ''}>선택 추가 (${searchSelection.size})</button>` : '');
  }

  function renderJobs() {
    const jobs = state.jobs || [];
    $('job-count').textContent = jobs.length;
    $('job-list').innerHTML = jobs.length ? jobs.map((item, index) => `<div class="job-card ${item.id === state.selectedJobId ? 'active' : ''}" data-job="${esc(item.id)}" role="listitem" tabindex="0" aria-label="${esc(item.clip?.name)} · ${esc(statusLabel(item))}"><div class="job-index">${String(index + 1).padStart(2, '0')}</div><div class="job-info"><div class="job-name" title="${esc(item.clip?.name)}">${esc(item.clip?.name || '애니메이션')}</div><div class="job-meta"><span class="job-status ${esc(item.status)}">${esc(statusLabel(item))}</span><span>·</span><span>${seconds(duration(item))} s</span>${windows(item).length ? `<span>· ${windows(item).length}타</span>` : ''}</div>${lockedJob(item) || item.error ? `<div class="job-progress">${esc(item.error || item.progressText || '작업을 준비하고 있습니다.')}</div>` : ''}</div><div class="job-actions"><button class="button subtle job-open" data-open-job="${esc(item.id)}" title="히트 구간 검토" aria-label="${esc(item.clip?.name)} 검토">검토 <span aria-hidden="true">→</span></button><button class="button subtle job-remove" data-remove-job="${esc(item.id)}" title="작업 목록에서 제거" aria-label="${esc(item.clip?.name)} 작업 제거" ${lockedJob(item) || analysisActive() ? 'disabled' : ''}><span aria-hidden="true">✕</span> 빼기</button></div></div>`).join('') : `<div class="empty-list empty-state"><span class="empty-icon" aria-hidden="true">↧</span><h3>작업 없음</h3><button type="button" class="button primary" data-proxy="drop-zone" ${connectionReady() ? '' : 'disabled'}>애니메이션 추가</button></div>`;
    const busy = jobs.filter(busyJob).length, waiting = jobs.filter(item => !item.pendingSave && ['draft', 'failed', 'cancelled'].includes(item.status)).length, review = jobs.filter(item => item.status === 'review').length;
    const [jobsLabel, jobsTone] = busy ? ['분석 중', 'busy'] : waiting ? [`대기 ${waiting}`, 'idle'] : review ? [`검토 ${review}`, 'warn'] : jobs.length ? ['완료', 'done'] : ['작업 없음', 'idle'];
    $('jobs-state').textContent = jobsLabel; $('jobs-state').setAttribute('data-tone', jobsTone);
  }

  function renderStage() {
    const selected = job();
    $('stage-title').textContent = selected?.clip?.name || '미리보기';
    $('stage-subtitle').textContent = selected ? `${selected.clip?.stateName ? `${selected.clip.stateName} · ` : ''}${seconds(duration(selected))}초 · ${statusLabel(selected)}` : '작업을 선택하세요';
    $('stage-subtitle').title = selected?.clip?.path || '';
    const stageTone = !selected ? 'idle' : selected.pendingSave || busyJob(selected) ? 'busy' : selected.status === 'saved' ? 'done' : ['review', 'failed'].includes(selected.status) ? 'warn' : 'idle';
    $('stage-state').textContent = selected ? statusLabel(selected) : '작업 없음'; $('stage-state').setAttribute('data-tone', stageTone);
    // 작업 바꾸기: 다른 단계로 돌아가지 않고 머리글에서 고른다(앱 메뉴로 보인다).
    const jobs = state.jobs || [];
    $('job-switch-slot').innerHTML = jobs.length > 1 ? `<select id="job-switch" aria-label="작업 바꾸기">${jobs.map((item, index) => option(item.id, `${String(index + 1).padStart(2, '0')} · ${item.clip?.name || '애니메이션'}`, state.selectedJobId)).join('')}</select>` : '';
    const frames = selected?.frames || [];
    const key = `${selected?.id || 'empty'}:${frames.length}:${frames[0]?.url || ''}:${selected?.status}:${selected ? selected.error || '' : connectionReady()}`;
    if (key !== lastPreviewKey) {
      lastPreviewKey = key;
      if (frames.length) {
        $('preview-area').innerHTML = '<div class="preview-grid composite-preview"><span class="view-label">사선</span><span class="view-label side-label">측면</span><img id="composite-frame" alt="동일 시간의 공격 애니메이션 사선 및 측면 미리보기"><span id="frame-stamp" class="frame-stamp"></span></div><div id="preview-banner" class="preview-banner" hidden></div>';
      } else if (selected) {
        const isBusy = busyJob(selected);
        $('preview-area').innerHTML = `<div class="stage-empty${isBusy ? ' busy' : ''}">${stageIcon}<h3>${isBusy ? '분석 중' : 'AI 분석 전'}</h3>${selected.error || isBusy ? `<p>${esc(selected.error || selected.progressText || '미리보기 촬영 중')}</p>` : ''}${isBusy ? '<div class="work-bar" aria-hidden="true"><span></span></div><button type="button" class="button stage-cancel" data-cancel-analysis="1">분석 취소</button>' : ''}</div>`;
      } else {
        $('preview-area').innerHTML = `<div class="stage-empty">${stageIcon}<h3>${connectionReady() ? '애니메이션을 추가하세요' : 'Unity 프로젝트를 연결하세요'}</h3></div>`;
      }
    }
    const total = duration(selected);
    $('seek').max = total || 1;
    $('timeline-ruler').innerHTML = Array.from({ length: 6 }, (_, i) => `<span style="left:${i * 20}%">${(total * i / 5).toFixed(2)}${i === 5 ? ' s' : ''}</span>`).join('');
    renderTimeline();
    updateFrame();
    const footer = selected?.clip?.compatible === false ? selected.clip.reason || '이 애니메이션은 자동 적용을 지원하지 않습니다.' : selected?.analysisStatus === 'no_hit' || selected?.analysisStatus === 'no-hit' ? 'AI가 타격 구간을 찾지 못했습니다.' : selected && ['review', 'ready', 'saved'].includes(selected.status) ? 'AI 결과는 저장 전 직접 검토하세요.' : '';
    $('stage-bottom').innerHTML = footer ? `<span class="dot"></span><span>${esc(footer)}</span>` : '';
  }

  function renderTimeline() {
    const selected = job();
    const total = duration(selected);
    $('timeline-windows').innerHTML = windows(selected).map((window, index) => `<div class="timeline-window ${window.id === selectedWindowId ? 'selected' : ''} ${window.uncertain ? 'uncertain' : ''}" data-window="${esc(window.id)}" style="left:${total ? clamp(number(window.start) / total * 100, 0, 100) : 0}%;width:${total ? clamp((number(window.end) - number(window.start)) / total * 100, 0, 100) : 0}%" title="${index + 1}타: ${seconds(window.start)}–${seconds(window.end)}초"><div class="timeline-handle start" data-edge="start"></div><span>${index + 1}</span><div class="timeline-handle end" data-edge="end"></div></div>`).join('');
    $('timeline-timings').innerHTML = selected && total ? Object.keys(timingPaths).filter(kind => kind !== 'comboTransition' || comboApplicable(selected)).map(kind => {
      const value = timingValue(selected, kind), suggestion = selected.timingSuggestions?.[kind];
      const actual = `<button type="button" id="timing-marker-${kind}" class="timing-marker ${kind}" data-timing-marker="${kind}" style="left:${clamp(value / total * 100, 0, 100)}%" title="${timingLabels[kind]} ${seconds(value)}초 · 드래그 또는 방향키로 조정" aria-label="${timingLabels[kind]} ${seconds(value)}초" ${!timingEnabled() || lockedJob(selected) ? 'disabled' : ''}><span>${kind === 'comboTransition' ? '콤보' : '종료'} ${seconds(value)}</span></button>`;
      return actual + (Number.isFinite(suggestion?.time) && suggestion.time >= 0 && suggestion.time <= total ? `<span class="timing-marker suggested ${kind}${suggestion.uncertain ? ' uncertain' : ''}" data-timing-suggestion="${kind}" style="left:${suggestion.time / total * 100}%" title="AI ${timingLabels[kind]} ${seconds(suggestion.time)}초${suggestion.uncertain ? ' · 확인 필요' : ''}"><span>AI</span></span>` : '');
    }).join('') : '';
    $('timeline-hint').textContent = windows(selected).length ? '히트 경계와 콤보·종료 마커를 드래그하세요' : '히트 구간을 추가하거나 AI 분석을 시작하세요';
    $('timeline').title = `${$('timeline-hint').textContent} · Space 재생 · ←→ 프레임`;
  }

  function nearestFrame(frames, time) {
    let best = frames[0];
    for (const frame of frames) if (Math.abs(number(frame.time) - time) < Math.abs(number(best.time) - time)) best = frame;
    return best;
  }

  function frameLabel(frame) {
    const match = String(frame?.id || '').match(/(?:^|_)f(\d+)$/i);
    return match ? String(Number(match[1])).padStart(4, '0') : String(frame?.id || '—').slice(-12);
  }

  function updateFrame() {
    const selected = job();
    const total = duration(selected);
    const frames = selected?.frames || [];
    const frame = frames.length ? nearestFrame(frames, currentTime) : null;
    const img = $('composite-frame');
    if (img && frame?.url && img.getAttribute('src') !== frame.url) img.src = frame.url;
    if ($('frame-stamp')) { $('frame-stamp').textContent = frame ? `F ${frameLabel(frame)} / ${seconds(frame.time)} s` : ''; $('frame-stamp').title = frame?.id || ''; }
    $('time-readout').innerHTML = `${seconds(currentTime)} <span>/ ${seconds(total)} s</span>`;
    $('frame-readout').textContent = frame ? `프레임 ${frameLabel(frame)}` : '프레임 —';
    $('frame-readout').title = frame?.id || '';
    $('seek').value = currentTime;
    $('playhead').style.left = `${total ? currentTime / total * 100 : 0}%`;
    const activeHits = windows(selected).filter(window => currentTime >= number(window.start) && currentTime <= number(window.end));
    const banner = $('preview-banner');
    if (banner) {
      banner.hidden = !activeHits.length;
      banner.textContent = activeHits.map(window => `${windows(selected).indexOf(window) + 1}타 판정 구간${window.uncertain ? ' · AI 확인 필요' : ''}`).join(' / ');
    }
  }

  function windowError(window, total) {
    if (!Number.isFinite(Number(window.start)) || !Number.isFinite(Number(window.end))) return '시작과 종료 시간을 숫자로 입력하세요.';
    if (number(window.start) < 0 || number(window.end) > total + .00001) return `0–${seconds(total)}초 범위 안에서 설정하세요.`;
    if (number(window.end) <= number(window.start)) return '종료 시간은 시작 시간보다 커야 합니다.';
    return '';
  }

  function integrationNotice() {
    if (integrationUpdateNeeded()) return `<div id="integration-update-steps" class="callout warning"><strong>저장하려면 Unity 연동 업데이트가 필요해요</strong><ol class="update-steps">${UPDATE_STEPS.map(step => `<li>${esc(step)}</li>`).join('')}</ol></div>`;
    const reason = timingBlockedReason();
    return reason ? `<div id="timing-blocked" class="callout warning">${esc(reason)}</div>` : '';
  }

  function renderTimingFields(selected) {
    const proposed = suggestedValues(selected);
    const applicableKinds = Object.keys(timingPaths).filter(kind => kind !== 'comboTransition' || comboApplicable(selected));
    const canApplyAll = applicableKinds.length > 0 && applicableKinds.every(kind => !suggestionError(selected, kind, proposed));
    const timingNotice = selected.timingError ? `<div id="timing-analysis-error" class="callout warning" role="status">${esc(selected.timingError)}</div>` : '';
    return `<section id="attack-timings" class="attack-timings"><div class="section-heading"><h2 title="공격 속도 적용 전 초입니다. 종료 이후 프레임도 끝까지 검토할 수 있습니다.">전환 시간</h2><button id="apply-all-timing-suggestions" class="text-button" ${!canApplyAll || lockedJob(selected) ? 'disabled' : ''}>AI 제안 모두 적용</button></div>${timingNotice}${integrationNotice()}${applicableKinds.map(kind => {
      const path = timingPaths[kind], value = timingValue(selected, kind), error = timingError(selected, kind);
      const suggestion = selected.timingSuggestions?.[kind], unavailable = suggestionError(selected, kind);
      const early = kind === 'comboTransition' && value >= 0 && value < lastHitEnd(selected) - .00001;
      return `<div class="timing-field"><div class="field"><label for="override-${path}">${timingLabels[kind]} (초)</label><input id="override-${path}" data-time-override="${path}" data-timing-kind="${kind}" type="number" min="${kind === 'actionEnd' ? '.001' : '0'}" max="${kind === 'actionEnd' ? duration(selected) : timingValue(selected, 'actionEnd')}" step="0.001" value="${value}" ${error ? 'aria-invalid="true"' : ''} ${!timingEnabled() || lockedJob(selected) ? 'disabled' : ''}><p class="${error ? 'hit-error' : 'field-note'}"${error ? '' : ` title="${esc(kind === 'comboTransition' ? '입력이 있으면 이 시간부터 다음 콤보로 전환합니다.' : comboApplicable(selected) ? '종료 후 이동·대기로 복귀합니다.' : '종료 후 공격을 마치거나 다음 단계로 진행합니다.')}"`}>${esc(error || (kind === 'comboTransition' ? '0초는 즉시 전환' : `클립 전체 ${seconds(duration(selected))} s`))}</p></div>${early ? '<p class="timing-warning" data-early-combo-warning>마지막 타격 전 전환 · 남은 타격이 끊길 수 있음</p>' : ''}<div class="timing-proposal"><div><strong>AI ${Number.isFinite(suggestion?.time) ? seconds(suggestion.time) + ' s' : '제안 없음'}</strong>${suggestion?.uncertain ? '<span class="hit-confidence">확인 필요</span>' : ''}<button type="button" class="text-button" data-apply-timing="${kind}" ${unavailable || lockedJob(selected) ? 'disabled' : ''}>제안 적용</button></div><p>${esc(suggestion?.reason || (selected.timingError ? selected.timingError : 'AI 분석 후 근거 표시'))}</p>${unavailable && suggestion ? `<p class="field-note">${esc(unavailable)}</p>` : ''}</div></div>`;
    }).join('')}${!comboApplicable(selected) ? '<p class="field-note" title="다음 콤보 전환은 일반 콤보 공격을 선택하면 설정할 수 있습니다.">콤보 전환은 일반 콤보 공격만</p>' : ''}</section>`;
  }

  function renderHits() {
    const selected = job();
    const hits = windows(selected);
    $('hit-count').textContent = hits.length;
    if (!selected) {
      $('hits-panel').innerHTML = emptyInspector('작업을 선택하면 AI가 찾은 히트 구간과 판단 근거를 확인하고 편집할 수 있습니다.');
      return;
    }
    const target = targetFor(selected);
    const previousHits = target?.windows || [];
    const analysisStatus = typeof selected.analysisStatus === 'string' ? selected.analysisStatus : selected.analysisStatus?.status;
    let callout = selected.pendingSave ? `<div class="callout warning">Unity 저장 결과 확인 중 · 편집 잠김${selected.error ? '<br>' + esc(selected.error) : ''}</div>` : selected.error ? `<div class="callout error">${esc(selected.error)}</div>` : '';
    if (['no_hit', 'no-hit', 'no_hits'].includes(analysisStatus)) callout += '<div class="callout warning">AI가 타격 구간을 찾지 못했습니다.</div>';
    if (['uncertain', 'undetermined', 'unresolved'].includes(analysisStatus)) callout += '<div class="callout warning">AI 판별 불확실 · 직접 검토하세요.</div>';
    if (selected.clip?.compatible === false) callout += `<div class="callout warning">자동 적용 제한: ${esc(selected.clip.reason || '애니메이션 시간과 공격 실행 시간을 안전하게 대응할 수 없습니다.')}</div>`;
    if (selected.analysisSummary || selected.reason || selected.analysisNotes?.length) callout += `<div class="callout">${esc(selected.analysisSummary || selected.reason || selected.analysisNotes.at(-1))}</div>`;
    callout = renderTimingFields(selected) + callout + renderVersions(selected);
    const hitSelected = hits.some(window => window.id === selectedWindowId);
    $('hits-panel').innerHTML = `<div class="inspector-summary"><strong>${hits.length ? `판정 구간 ${hits.length}개` : '판정 구간 없음'}</strong><span class="inspector-summary-actions">${hitSelected ? '<button id="clear-hit-selection" type="button" class="text-button clear-button" title="선택한 구간 해제 (구간은 그대로)">선택 해제</button>' : ''}<button id="add-hit" class="text-button" ${busyJob(selected) || !duration(selected) ? 'disabled' : ''} title="현재 시간에 구간 추가">＋ 추가</button></span></div>${callout}${hits.length ? hits.map((window, index) => {
      const error = windowError(window, duration(selected));
      const sourceIndex = window.sourceIndex ?? (previousHits[index]?.sourceIndex ?? (index < previousHits.length ? index : -1));
      return `<article class="hit-card ${window.id === selectedWindowId ? 'selected' : ''}" data-hit-card="${esc(window.id)}"><div class="hit-card-header"><div class="hit-name"><span>${index + 1}타</span> 판정 구간${window.uncertain ? '<span class="hit-confidence">확인 필요</span>' : ''}</div><button class="icon-button" data-delete-hit="${esc(window.id)}" title="히트 구간 삭제" aria-label="${index + 1}타 구간 삭제" ${busyJob(selected) ? 'disabled' : ''}>×</button></div><div class="row-fields"><div class="field"><label for="hit-${esc(window.id)}-start">시작 (초)</label><input id="hit-${esc(window.id)}-start" data-hit-input="${esc(window.id)}" data-boundary="start" type="number" min="0" max="${duration(selected)}" step="0.001" value="${seconds(window.start)}" ${busyJob(selected) ? 'disabled' : ''}></div><div class="field"><label for="hit-${esc(window.id)}-end">종료 (초)</label><input id="hit-${esc(window.id)}-end" data-hit-input="${esc(window.id)}" data-boundary="end" type="number" min="0" max="${duration(selected)}" step="0.001" value="${seconds(window.end)}" ${busyJob(selected) ? 'disabled' : ''}></div></div><p class="hit-duration">유지 ${seconds(number(window.end) - number(window.start))} s</p>${error ? `<p class="hit-error">${esc(error)}</p>` : ''}${target ? `<div class="field hit-mapping"><label for="hit-${esc(window.id)}-source" title="데미지 · 피드백 값 연결">값 연결</label><select id="hit-${esc(window.id)}-source" data-hit-source="${esc(window.id)}">${option(-1, '새 타격 · 기본 공격 값 상속', sourceIndex)}${previousHits.map((old, i) => option(old.sourceIndex ?? i, `기존 ${i + 1}타 유지 (${seconds(old.start)}–${seconds(old.end)}s)`, sourceIndex)).join('')}</select></div>` : ''}${window.reason ? `<p class="hit-reason">${esc(window.reason)}</p>` : ''}</article>`;
    }).join('') : ''}<div class="review-box"><label class="review-check ui-switch" title="프레임, 판정 경계, 콤보 전환과 공격 종료를 확인합니다."><input id="reviewed-check" type="checkbox" ${selected.reviewed ? 'checked' : ''} ${busyJob(selected) ? 'disabled' : ''}><span><strong>구간·전환 검토 완료</strong></span></label></div>`;
  }

  // 다시 분석하기 전 결과: 되돌리면 지금 결과가 목록에 남아 다시 바꿀 수 있다.
  function renderVersions(selected) {
    const versions = [...(selected.versions || [])].reverse();
    if (!versions.length) return '';
    const open = Boolean($('version-list')?.open);
    const time = value => new Date(value).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    return `<details id="version-list" class="ui-advanced"${open ? ' open' : ''}><summary>이전 결과 ${versions.length}개</summary><div class="ui-advanced-body">${versions.map(version =>
      `<div class="version-row"><span>${esc(time(version.savedUtc))} · 구간 ${version.windows?.length || 0}개</span><button type="button" class="text-button" data-restore-version="${esc(version.savedUtc)}" ${lockedJob(selected) || analysisActive() ? 'disabled' : ''}>되돌리기</button></div>`).join('')}</div></details>`;
  }

  function renderSave() {
    const selected = job();
    if (!selected) {
      $('save-panel').innerHTML = emptyInspector('검토한 히트 구간을 기존 공격 데이터에 적용하거나 템플릿을 이용해 새 공격으로 등록합니다.');
      return;
    }
    const isNew = selected.mode === 'register';
    const sources = state.sources || [];
    const sourceTargets = (state.targets || []).filter(target => !selected.sourceGuid || target.sourceGuid === selected.sourceGuid);
    const groups = (state.groups || []).filter(group => !selected.sourceGuid || group.sourceGuid === selected.sourceGuid);
    const group = groups.find(item => String(item.id) === String(selected.group));
    const target = targetFor(selected);
    const targetOptions = sourceTargets.map(item => {
      // Say why an attack is left out, so a missing animation in the game data is not mistaken for an app fault.
      const why = /상태 이름이 비어/.test(item.reason || '') ? '애니메이션 미지정' : '자동 저장 미지원';
      const status = item.supported === false ? ` · 지원 제외(${why})` : item.needsClipAssignment ? ` · 클립 없음${isNew ? '' : ' · 저장 시 연결'}` : '';
      return option(item.actionPath, `${item.label || item.actionPath}${status}`, isNew ? selected.templatePath : selected.actionPath);
    }).join('');
    const changesClip = target?.needsClipAssignment || (target?.currentClip && !sameClip(target.currentClip, selected.clip));
    const clipAssignment = !isNew && changesClip && target.supported !== false
      ? `<div id="clip-assignment-notice" class="callout" style="margin-top:12px" title="상태 이름과 전이는 유지합니다.">${target.currentClip ? `기존 클립 <strong>${esc(target.currentClip.name)}</strong> 교체` : '클립 없음'} → <strong>${esc(target.animationName)}</strong>에 <strong>${esc(selected.clip?.name)}</strong> 연결</div>` : '';
    const currentClip = target?.currentClip ? `<p class="field-note" style="margin-top:7px;overflow-wrap:anywhere" title="${esc(target.currentClip.path)}">현재 클립: ${esc(target.currentClip.name)}</p>` : '';
    const attackDuration = `<div class="timing-save-summary"><p id="attack-duration-change" class="field-note" title="클립 전체 길이 ${seconds(duration(selected))} s">공격 종료: ${target ? seconds(target.duration) + ' s → ' : ''}${seconds(timingValue(selected, 'actionEnd'))} s${comboApplicable(selected) ? ` · 콤보 전환 ${seconds(timingValue(selected, 'comboTransition'))} s` : ''}</p><button id="go-timings" class="text-button" title="2단계에서 전환 시간과 AI 제안을 편집합니다.">전환 시간 편집 <span aria-hidden="true">→</span></button></div>`;
    const savedAssets = selected.savedAssets || [];
    const saveAdvancedOpen = Boolean($('save-advanced')?.open);
    $('save-panel').innerHTML = `${selected.pendingSave ? `<div class="callout warning">이전 저장 결과 확인 중${selected.error ? '<br>' + esc(selected.error) : ''}</div>` : ''}<div class="save-mode" role="group" aria-label="저장 방식"><button data-save-mode="update" class="${!isNew ? 'active' : ''}">기존 공격 수정</button><button data-save-mode="register" class="${isNew ? 'active' : ''}">새 공격 등록</button></div><div class="field"><label for="source-select" title="ScriptableObject">대상 폼</label><select id="source-select">${option('', sources.length ? '대상 폼 선택' : '공격 데이터 없음', selected.sourceGuid)}${sources.map(item => option(item.guid, item.label || item.name || item.guid, selected.sourceGuid)).join('')}</select></div>${isNew ? `<div class="field"><label for="group-select">공격 종류</label><select id="group-select">${option('', '공격 종류 선택', selected.group)}${groups.map(item => option(item.id, `${item.label}${item.supported === false ? ' · 지원 제외' : ''}`, selected.group)).join('')}</select></div><div class="field"><label for="template-select">템플릿</label><select id="template-select" title="템플릿을 복사하고 새 애니메이션과 히트 구간을 연결합니다. 목록형 공격은 단계 추가, 단일 공격은 생성·교체합니다.">${option('', '복사할 공격 선택', selected.templatePath)}${targetOptions}</select></div>` : `<div class="field"><label for="target-select">공격 단계</label><select id="target-select">${option('', '공격 단계 선택', selected.actionPath)}${targetOptions}</select></div>`}${target?.animationName ? `<p class="field-note" style="margin-top:8px">현재 상태: ${esc(target.animationName)} · ${target.needsClipAssignment ? '클립 없음' : seconds(target.duration) + ' s'}</p>` : ''}${target?.supported === false || group?.supported === false ? `<div class="callout warning" style="margin-top:12px">${esc(target?.reason || group?.reason || '이 공격은 별도 판정 로직을 사용하므로 자동 적용을 지원하지 않습니다.')}</div>` : ''}${currentClip}${clipAssignment}${attackDuration}${renderOverrideFields(selected)}<hr class="form-separator"><label class="checkbox-field ui-switch" title="ScriptableObject와 필요한 Animator Controller를 복제합니다."><input id="copy-check" type="checkbox" ${selected.copy ? 'checked' : ''}><span>복사본에 저장</span></label>${selected.copy ? '' : '<p class="field-note copy-warning" title="Unity Undo와 변경 전 스냅샷을 제공합니다.">원본 직접 수정 · Undo 가능</p>'}<div class="callout" style="margin-top:15px;margin-bottom:0" title="타수 증가에 따른 피해 변화는 저장 전 변경 내용에서 확인합니다.">기존 타격 값 유지 · 신규 타격은 기본값 상속</div>${renderDiff(selected)}<div class="review-box"><label class="review-check ui-switch" title="타격 수, 값 상속 및 보정한 시간 설정을 함께 검토합니다."><input id="save-reviewed-check" type="checkbox" ${selected.reviewed ? 'checked' : ''} ${busyJob(selected) ? 'disabled' : ''}><span><strong>저장 내용 확인</strong></span></label></div>${savedAssets.length ? `<hr class="form-separator"><div class="diff-title">저장된 에셋</div>${savedAssets.map(asset => { const path = typeof asset === 'string' ? asset : asset.path; return `<div class="saved-asset"><span title="${esc(path || '')}">${esc(String(path || asset.label || '에셋').split('/').pop())}</span>${path ? `<button class="text-button" data-reveal-asset="${esc(path)}">열기 ↗</button>` : ''}</div>`; }).join('')}` : ''}${selected.copy ? `<details id="save-advanced" class="ui-advanced"${saveAdvancedOpen ? ' open' : ''}><summary>고급 설정</summary><div class="ui-advanced-body"><div class="field"><label for="output-folder">저장 폴더</label><input id="output-folder" value="${esc(selected.outputFolder || '')}" placeholder="Assets/AutoHitTimer/Generated" title="Unity 프로젝트의 Assets 내부 경로"></div></div></details>` : ''}`;
    renderChoices();
  }

  // 옵션이 6개 이하인 저장 대상 <select>는 알약 버튼으로 보여 준다. <select>는 DOM에 그대로 두고(값·change 이벤트·테스트),
  // 버튼을 누르면 같은 값으로 'change'를 보낸다. 옵션이 많거나 막힌 옵션이 있으면 그대로 목록으로 둔다.
  function choiceClearable(id, select) { return id !== 'group-select' && [...select.options].some(item => item.value === ''); }

  function renderChoices() {
    for (const id of ['source-select', 'group-select', 'template-select', 'target-select']) {
      const select = $(id);
      if (!select) continue;
      const items = [...select.options].filter(item => item.value !== '');
      if (!items.length || items.length > 6 || items.some(item => item.disabled)) continue;
      const group = document.createElement('div');
      group.className = 'ui-chips save-choices';
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', select.closest('.field')?.querySelector('label')?.textContent || id);
      if (select.title) group.title = select.title;
      // 빈 값(선택 없음)을 허용하는 칸은 눌린 칩을 다시 누르면 선택 해제된다. 공격 종류는 꼭 하나가 필요하다.
      const clearable = choiceClearable(id, select);
      group.innerHTML = items.map(item => `<button type="button" data-choice-for="${esc(id)}" data-value="${esc(item.value)}" aria-pressed="${select.value === item.value}"${clearable && select.value === item.value ? ' title="다시 누르면 선택 해제"' : ''} ${select.disabled ? 'disabled' : ''}>${esc(item.textContent)}</button>`).join('');
      select.classList.add('ui-hidden-select');
      select.tabIndex = -1;
      select.setAttribute('aria-hidden', 'true');
      select.after(group);
    }
  }

  function renderOverrideFields(selected) {
    const existing = selected.timeOverrides || [];
    const fields = [...(targetFor(selected)?.timeSettings || []), ...overrideFields];
    for (const item of existing) if (!fields.some(field => field.path === item.path)) fields.push({ ...item, label: item.path, min: item.path === 'Feedback.Slash.SlashVFXStartTime' ? -1 : 0 });
    if (!fields.length) return '';
    const context = selected.id + ':' + targetIdentity(selected);
    timeSettingsOpen = context === timeSettingsContext ? $('time-settings')?.open ?? timeSettingsOpen : false;
    timeSettingsContext = context;
    const labels = {
      'Execution.Duration': '공격 종료',
      'Execution.ComboTransitionTime': '다음 콤보 전환',
      'Execution.Movement.MovementStartTime': '이동 시작',
      'Execution.Movement.MovementEndTime': '이동 종료',
      'Execution.Movement.TargetApproach.ApproachEndTime': '타겟 접근 종료',
      'Execution.Movement.TargetApproach.RotationEndTime': '타겟 회전 종료',
      'Feedback.Trail.TrailStartTime': '트레일 시작',
      'Feedback.Trail.TrailEndTime': '트레일 종료',
      'Feedback.Slash.SlashVFXStartTime': '슬래시 이펙트 시작'
    };
    const settings = [...new Map(fields.map(item => [item.path, item])).values()].filter(item => !Object.values(timingPaths).includes(item.path)).map(item => ({
      ...item, max: item.active === false ? null : Math.min(duration(selected), timingValue(selected, 'actionEnd'), Number.isFinite(item.max) ? item.max : Infinity), value: existing.find(override => override.path === item.path)?.value ?? item.value ?? ''
    }));
    const invalid = item => item.active !== false && item.value !== '' && (number(item.value) < number(item.min) || item.max != null && number(item.value) > item.max);
    return '<details id="time-settings" style="margin-top:16px"' + (timeSettingsOpen || settings.some(invalid) ? ' open' : '') + '><summary class="diff-title">공격 시간 설정 (' + settings.length + '개)</summary><p class="field-note">이동과 이펙트 시간을 수정합니다. 활성 설정은 공격 종료 이내로 맞추세요.</p>' + settings.map(item => {
      const path = item.path;
      return '<div class="field"><label for="override-' + esc(path) + '">' + esc(labels[path] || item.label || path) + ' (초)</label><input id="override-' + esc(path) + '" data-time-override="' + esc(path) + '" type="number" min="' + number(item.min) + '"' + (item.max == null ? '' : ' max="' + item.max + '"') + ' step="0.001" value="' + esc(item.value) + '"' + (invalid(item) ? ' aria-invalid="true"' : '') + '><p class="' + (invalid(item) ? 'hit-error' : 'field-note') + '">' + (item.active === false ? '현재 공격에서 비활성인 설정입니다.' : '허용 범위 ' + number(item.min) + '–' + seconds(item.max) + '초') + '</p></div>';
    }).join('') + '</details>';
  }

  function renderDiff(selected) {
    if (!preview || previewJobId !== selected.id) return '';
    const issues = preview.issues || [];
    const beforeCount = preview.hitCountBefore ?? preview.before?.windows?.length ?? '?';
    const afterCount = preview.hitCountAfter ?? windows(selected).length;
    let summary = preview.summary;
    if (typeof summary === 'object') summary = Object.entries(summary || {}).map(([key, value]) => key + ': ' + (typeof value === 'object' ? JSON.stringify(value) : value)).join('\n');
    const mapping = preview.mapping;
    const clipAssignment = preview.clipAssignment;
    const affectedAttacks = preview.affectedAttacks || [];
    const durationChange = Number.isFinite(preview.before?.duration) && Number.isFinite(preview.after?.duration)
      ? '<div id="duration-diff" class="diff-counts">공격 종료 <strong>' + seconds(preview.before.duration) + ' s</strong><span>→</span><strong>' + seconds(preview.after.duration) + ' s</strong></div>' : '';
    const comboChange = Number.isFinite(preview.before?.comboTransitionTime) && Number.isFinite(preview.after?.comboTransitionTime)
      ? '<div class="diff-counts">콤보 전환 <strong>' + seconds(preview.before.comboTransitionTime) + ' s</strong><span>→</span><strong>' + seconds(preview.after.comboTransitionTime) + ' s</strong></div>' : '';
    const damage = Number.isFinite(preview.damageBefore) && Number.isFinite(preview.damageAfter)
      ? '<div class="diff-counts">기본 피해 계수 <strong>' + esc(preview.damageBefore) + '</strong><span>→</span><strong>' + esc(preview.damageAfter) + '</strong></div><p class="field-note" style="margin-top:7px">' + esc(preview.damageNote) + '</p>' : '';
    return '<div class="diff-box"><div class="diff-title">' + (preview.canApply ? '변경 내용 검토' : '적용 전 확인 필요') + '</div><p class="diff-summary">' + esc(summary || '').replace(/\n/g, '<br>') + '</p><div class="diff-counts">타격 수 <strong>' + esc(beforeCount) + '</strong><span>→</span><strong>' + esc(afterCount) + '</strong></div>' + damage +
      (mapping ? '<p id="hit-mapping-counts" class="field-note" style="margin-top:10px">기존 값 유지 ' + esc(mappingCount(mapping.retained ?? mapping.preserved ?? mapping.kept)) + '개 · 제거 ' + esc(mappingCount(mapping.removed)) + '개 · 신규 상속 ' + esc(mappingCount(mapping.added)) + '개</p>' : '') +
      (preview.proposedStateName ? '<div class="diff-detail">새 Animator 상태: ' + esc(preview.proposedStateName) + '</div>' : '') +
      durationChange + comboChange +
      (preview.warnings?.length ? '<ul class="diff-issues timing-warning" id="timing-diff-warnings">' + preview.warnings.map(warning => '<li>' + esc(typeof warning === 'string' ? warning : warning.message || warning.reason) + '</li>').join('') + '</ul>' : '') +
      (affectedAttacks.length ? '<div id="shared-state-notice" class="callout warning"><strong>같은 Animator 상태를 쓰는 공격</strong><ul>' + affectedAttacks.map(item => '<li>' + esc(item.sourceName) + ' / ' + esc(item.label) + '</li>').join('') + '</ul>이 공격들의 재생 클립도 바뀝니다 (구간·시간은 별도 수정).</div>' : '') +
      (clipAssignment ? '<div id="clip-assignment-diff" class="diff-detail"><strong>' + (clipAssignment.previousClipName ? '기존 클립 교체' : '기존 상태에 클립 연결') + '</strong><br>상태: ' + esc(clipAssignment.stateName) + '<br>' + esc(clipAssignment.previousClipName || '클립 없음') + ' → ' + esc(clipAssignment.clipName) + (clipAssignment.previousClipPath ? '<br>기존: ' + esc(clipAssignment.previousClipPath) : '') + (clipAssignment.clipPath ? '<br>연결: ' + esc(clipAssignment.clipPath) : '') + '<br>' + (selected.copy ? '복제한 Animator Controller에 클립을 연결합니다.' : '원본 Animator Controller에 클립을 연결합니다.') + '</div>' : '') +
      (issues.length ? '<ul class="diff-issues">' + issues.map(issue => '<li>' + esc(typeof issue === 'string' ? issue : issue.message || issue.reason || JSON.stringify(issue)) + '</li>').join('') + '</ul>' : '') +
      (preview.before || preview.after ? '<details class="diff-detail"><summary>변경 데이터 자세히 보기</summary><div>' + esc(JSON.stringify({ before: preview.before, after: preview.after }, null, 2)) + '</div></details>' : '') + '</div>';
  }

  function renderFooter() {
    const selected = job();
    if (!selected) {
      $('inspector-footer').innerHTML = '<button class="button primary" disabled>검토 후 저장</button>';
      return;
    }
    if (selected.pendingSave) {
      $('inspector-footer').innerHTML = '<button class="button primary" disabled title="Unity 연결이 복구되면 자동으로 확인합니다.">Unity 저장 결과 확인 중</button>';
      return;
    }
    if (currentTab === 'hits') {
      $('inspector-footer').innerHTML = `<button id="go-save" class="button primary" title="분석과 편집만으로는 게임 데이터가 바뀌지 않습니다.">저장 대상 선택 <span aria-hidden="true">→</span></button>`;
    } else {
      if (otherContext(selected)) {
        $('inspector-footer').innerHTML = '<button id="preview-change" class="button primary" disabled>변경 내용 검토</button><p>지금 고른 인물·무기와 다른 조건에서 촬영했어요. 되돌리거나 다시 분석하세요. 검토 표시는 그대로 남아 있어요.</p>';
        return;
      }
      const canApply = preview?.canApply && selected.reviewed && previewJobId === selected.id;
      $('inspector-footer').innerHTML = `<button id="${canApply ? 'apply-change' : 'preview-change'}" class="button primary">${canApply ? selected.copy ? '검토한 복사본 저장' : selected.mode === 'register' ? '검토한 공격 등록' : '검토한 변경 적용' : '변경 내용 검토'}</button>${!selected.reviewed ? '<p>저장 내용 확인을 체크하세요</p>' : ''}`;
    }
  }

  function renderButtons() {
    const selected = job();
    const locked = pendingOperations > 0;
    $('select-project').disabled = locked || analysisActive();
    $('refresh-catalog').disabled = !state.projectPath || locked || analysisActive();
    $('search-button').disabled = !connectionReady() || locked || state.busy || analysisActive() || searchActive() || searchCancelPending;
    $('cancel-search').hidden = !searchActive() && !searchCancelPending;
    $('cancel-search').disabled = searchCancelPending;
    $('search-mode').disabled = locked || searchCancelPending;
    for (const button of document.querySelectorAll('#search-mode-seg button')) button.disabled = $('search-mode').disabled;
    $('animation-query').disabled = locked || searchActive() || searchCancelPending;
    $('drop-zone').disabled = !connectionReady() || locked || searchActive() || searchCancelPending;
    if ($('actor-select')) $('actor-select').disabled = !connectionReady() || locked;
    if ($('add-search-results')) $('add-search-results').disabled = !searchSelection.size || !connectionReady() || locked || searchActive();
    for (const checkbox of document.querySelectorAll('[data-result]')) checkbox.disabled = !connectionReady() || locked || searchActive();
    $('analyze-all').disabled = !canAnalyze() || !state.actorId || locked || !(state.jobs || []).some(item => !item.pendingSave && ['draft', 'failed', 'cancelled'].includes(item.status));
    $('cancel-analysis').hidden = !analysisActive();
    $('cancel-analysis').disabled = locked;
    for (const button of document.querySelectorAll('[data-cancel-analysis]')) button.disabled = locked || !analysisActive();
    $('analyze-selected').hidden = !selected;
    $('analyze-selected').disabled = !selected || !canAnalyze() || !state.actorId || locked || Boolean(selected.pendingSave);
    $('analyze-selected').innerHTML = `<span aria-hidden="true">✦</span> ${selected?.frames?.length ? '다시 분석' : 'AI 분석'}`;
    const hasFrames = Boolean(selected?.frames?.length);
    $('play-pause').disabled = !hasFrames;
    $('previous-frame').disabled = !hasFrames;
    $('next-frame').disabled = !hasFrames;
    $('seek').disabled = !duration(selected);
    for (const input of document.querySelectorAll('[data-timing-kind]')) input.disabled = locked || lockedJob(selected) || !timingEnabled();
    for (const marker of document.querySelectorAll('[data-timing-marker]')) marker.disabled = locked || lockedJob(selected) || !timingEnabled();
    for (const button of document.querySelectorAll('[data-apply-timing]')) button.disabled = locked || lockedJob(selected) || Boolean(suggestionError(selected, button.dataset.applyTiming));
    if ($('apply-all-timing-suggestions')) {
      const proposed = suggestedValues(selected), kinds = Object.keys(timingPaths).filter(kind => kind !== 'comboTransition' || comboApplicable(selected));
      $('apply-all-timing-suggestions').disabled = locked || lockedJob(selected) || !kinds.length || kinds.some(kind => suggestionError(selected, kind, proposed));
    }
    if ($('preview-change')) $('preview-change').disabled = locked || otherContext(selected) || !connectionReady() || state.busy || !selected?.reviewed || !windows(selected).length || !selected?.sourceGuid || !(selected?.mode === 'register' ? selected.group && selected.templatePath : selected?.actionPath) || windows(selected).some(window => windowError(window, duration(selected)));
    if ($('apply-change')) $('apply-change').disabled = locked || !connectionReady() || state.busy || !selected?.reviewed;
    if ($('install-integration')) $('install-integration').disabled = locked || state.busy || analysisActive() || searchActive();
    if (lockedJob(selected)) for (const control of document.querySelectorAll('#hits-panel input, #hits-panel select, #hits-panel button, #save-panel input, #save-panel select, #save-panel button')) control.disabled = true;
  }

  async function patchJob(patch) {
    const selected = job();
    if (!selected || lockedJob(selected)) return;
    preview = null;
    if (targetIdentity({ ...selected, ...patch }) !== targetIdentity(selected)) patch = { ...patch, timeOverrides: [] };
    if (Object.keys(patch).some(key => !['timeOverrides', 'reviewed'].includes(key))) overrideFields = [];
    await run('작업 수정 실패', () => api.updateJob(selected.id, patch));
    render();
  }

  async function patchWindows(next) {
    await patchJob({ windows: next, reviewed: false });
  }

  function switchTab(tab) {
    if (!['hits', 'save'].includes(tab)) return;
    currentTab = tab;
    for (const name of ['hits', 'save']) {
      $(`tab-${name}`).classList.toggle('active', name === tab);
      $(`tab-${name}`).setAttribute('aria-selected', String(name === tab));
      $(`${name}-panel`).hidden = name !== tab;
    }
    showStep(tab);
    renderFooter();
    renderButtons();
  }

  // 단계 탭(1 애니메이션 · 2 히트 구간 · 3 저장·등록): 화면 배치만 바꾼다. 2·3단계는 위의 탭 상태를 그대로 쓴다.
  function showStep(step) {
    if (!['jobs', 'hits', 'save'].includes(step)) return;
    currentStep = step;
    $('workspace').setAttribute('data-step', step);
    for (const name of ['jobs', 'hits', 'save']) {
      $(`tab-${name}`).classList.toggle('active', name === step);
      $(`tab-${name}`).setAttribute('aria-selected', String(name === step));
    }
  }

  function stopPlayback() {
    playing = false;
    if (animationRequest) cancelAnimationFrame(animationRequest);
    animationRequest = 0;
    $('play-pause').textContent = '▶';
    $('play-pause').classList.remove('playing');
    $('play-pause').setAttribute('aria-label', '재생');
  }

  function togglePlayback() {
    if (!job()?.frames?.length) return;
    if (playing) return stopPlayback();
    if (currentTime >= duration(job())) currentTime = 0;
    playing = true;
    lastPlaybackTime = performance.now();
    $('play-pause').textContent = 'Ⅱ';
    $('play-pause').classList.add('playing');
    $('play-pause').setAttribute('aria-label', '일시 정지');
    const tick = now => {
      if (!playing) return;
      currentTime += (now - lastPlaybackTime) / 1000 * number($('playback-speed').value, 1);
      lastPlaybackTime = now;
      if (currentTime >= duration(job())) { currentTime = duration(job()); stopPlayback(); }
      updateFrame();
      if (playing) animationRequest = requestAnimationFrame(tick);
    };
    animationRequest = requestAnimationFrame(tick);
  }

  function stepFrame(direction) {
    stopPlayback();
    const frames = [...(job()?.frames || [])].sort((a, b) => number(a.time) - number(b.time));
    const next = direction > 0 ? frames.find(frame => number(frame.time) > currentTime + .0001) : frames.reverse().find(frame => number(frame.time) < currentTime - .0001);
    currentTime = next ? number(next.time) : direction > 0 ? duration(job()) : 0;
    updateFrame();
  }

  function selectHit(id, seek = true) {
    selectedWindowId = id;
    const hit = windows(job()).find(item => item.id === id);
    if (seek && hit) { stopPlayback(); currentTime = number(hit.start); updateFrame(); }
    renderTimeline();
    renderHits();
  }

  async function searchAnimations() {
    if (!connectionReady()) { showNotice('먼저 Unity 프로젝트를 연결해 주세요.'); return; }
    if (pendingOperations || state.busy || analysisActive() || searchActive() || searchCancelPending) return;
    const query = $('animation-query').value.trim();
    const mode = $('search-mode').value;
    resetSearch();
    if (!query) {
      searchMessage = mode === 'semantic' ? '찾고 싶은 동작을 설명해 주세요. 예: 앞으로 돌진하며 검을 두 번 휘두르는 공격' : '클립 이름, Animator 상태 또는 경로를 입력해 주세요.';
      renderSearch();
      $('search-advanced').open = true;
      $('animation-query').focus();
      return;
    }
    const generation = searchGeneration;
    const context = searchContext();
    searchPending = true;
    renderSearch();
    renderButtons();
    try {
      const result = await api.searchAnimations(query, { mode });
      if (generation !== searchGeneration || context !== searchContext()) return;
      searchResults = Array.isArray(result) ? result : result?.clips || result?.animations || result?.results || [];
      searchResultMode = result?.mode || mode;
      searchSelection = new Set();
      searchMessage = result?.summary || (searchResults.length ? `${searchResults.length}개의 후보를 찾았습니다. 추가할 애니메이션을 선택하세요.` : '일치하는 애니메이션이 없습니다. 다른 동작이나 이름으로 검색해 보세요.');
      searchDetails = `${Number.isFinite(result?.searchedCount) ? `${result.searchedCount}개 후보 검토 · ` : ''}${searchResults.length}개 결과${result?.truncated ? ' · 추가 후보가 있어 상위 결과만 표시합니다.' : ''}`;
    } catch (error) {
      if (generation !== searchGeneration || context !== searchContext()) return;
      const cancelled = error?.code === 'CANCELLED' || error?.name === 'AbortError';
      searchFailed = !cancelled;
      searchMessage = cancelled ? '검색을 취소했습니다.' : `검색하지 못했습니다: ${error?.message || String(error)}${mode === 'semantic' ? ' 이름으로 찾기도 사용할 수 있습니다.' : ''}`;
    } finally {
      if (generation === searchGeneration) searchPending = false;
      renderSearch();
      renderButtons();
    }
  }

  async function cancelSearch(message = '검색을 취소했습니다.') {
    const active = searchActive();
    resetSearch(message);
    if (active && !searchCancelPending) {
      searchCancelPending = true;
      renderSearch();
      renderButtons();
      try { await api.cancelAnimationSearch(); }
      catch (error) { showNotice(`검색 취소 실패: ${error?.message || String(error)}`, 'error'); }
      finally { searchCancelPending = false; }
    }
    renderSearch();
    renderButtons();
  }

  async function importFiles(files) {
    if (!connectionReady()) { showNotice('먼저 Unity 프로젝트를 연결해 주세요.'); return; }
    if (pendingOperations || searchActive() || searchCancelPending) return;
    const paths = Array.from(files).map(file => api.filePath(file)).filter(Boolean);
    if (!paths.length) return;
    if (paths.some(path => !/\.(fbx|anim)$/i.test(path))) { showNotice('FBX 또는 ANIM 파일만 추가할 수 있습니다.', 'error'); return; }
    resetSearch();
    const generation = searchGeneration;
    const context = searchContext();
    renderSearch();
    const result = await run('애니메이션 파일 가져오기 실패', () => api.importFiles(paths));
    if (generation !== searchGeneration || context !== searchContext()) return;
    const clips = Array.isArray(result) ? result : result?.clips || result?.animations || [];
    if (clips.length === 1) await run('작업 추가 실패', () => api.addJobs(clips));
    else if (clips.length > 1) {
      searchResults = clips;
      searchSelection = new Set();
      searchMessage = `${clips.length}개의 클립을 가져왔습니다. 추가할 애니메이션을 선택하세요.`;
      renderSearch();
      showNotice(`${clips.length}개의 클립을 찾았습니다. 분석할 클립을 선택해 주세요.`);
    }
  }

  $('search-form').addEventListener('submit', event => { event.preventDefault(); searchAnimations(); });
  $('animation-query').addEventListener('keydown', event => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); searchAnimations(); } });
  $('search-mode').addEventListener('change', () => cancelSearch(''));
  $('cancel-search').addEventListener('click', () => cancelSearch());
  $('select-project').addEventListener('click', async () => { await cancelSearch(''); await run('프로젝트 선택 실패', () => api.selectProject()); });
  $('refresh-catalog').addEventListener('click', () => run('목록 새로고침 실패', () => api.refreshCatalog()));
  $('drop-zone').addEventListener('click', () => $('file-input').click());
  $('file-input').addEventListener('change', event => { importFiles(event.target.files); event.target.value = ''; });
  $('drop-zone').addEventListener('dragover', event => { event.preventDefault(); if (connectionReady()) $('drop-zone').classList.add('dragging'); });
  $('drop-zone').addEventListener('dragleave', () => $('drop-zone').classList.remove('dragging'));
  $('drop-zone').addEventListener('drop', event => { event.preventDefault(); $('drop-zone').classList.remove('dragging'); importFiles(event.dataTransfer.files); });
  document.addEventListener('dragover', event => event.preventDefault());
  document.addEventListener('drop', event => event.preventDefault());
  $('analyze-all').addEventListener('click', () => run('순차 분석 시작 실패', () => api.analyzeJobs((state.jobs || []).filter(item => !item.pendingSave && ['draft', 'failed', 'cancelled'].includes(item.status)).map(item => item.id))));
  $('analyze-selected').addEventListener('click', () => { if (job()) { preview = null; run('분석 시작 실패', () => api.analyzeJobs([job().id])); } });
  $('cancel-analysis').addEventListener('click', () => run('분석 취소 실패', () => api.cancelAnalysis()));
  $('tab-jobs').addEventListener('click', () => { showStep('jobs'); renderButtons(); });
  $('tab-hits').addEventListener('click', () => switchTab('hits'));
  $('tab-save').addEventListener('click', () => switchTab('save'));
  $('play-pause').addEventListener('click', togglePlayback);
  $('previous-frame').addEventListener('click', () => stepFrame(-1));
  $('next-frame').addEventListener('click', () => stepFrame(1));
  $('seek').addEventListener('input', event => { stopPlayback(); currentTime = number(event.target.value); updateFrame(); });

  document.addEventListener('click', async event => {
    const button = event.target.closest('button');
    if (button?.disabled) return;
    if (button && button.id !== 'dismiss-notice') moveOn();
    if (button?.dataset.searchMode && $('search-mode').value !== button.dataset.searchMode) { $('search-mode').value = button.dataset.searchMode; $('search-mode').dispatchEvent(new Event('change', { bubbles: true })); }
    if (button?.dataset.speed) {
      $('playback-speed').value = button.dataset.speed;
      for (const item of document.querySelectorAll('#playback-speed-seg [data-speed]')) item.setAttribute('aria-pressed', String(item === button));
    }
    if (button?.dataset.choiceFor) {
      const select = $(button.dataset.choiceFor);
      if (!select || select.disabled) return;
      const next = select.value !== button.dataset.value ? button.dataset.value : choiceClearable(button.dataset.choiceFor, select) ? '' : null;
      if (next !== null) { select.value = next; select.dispatchEvent(new Event('change', { bubbles: true })); }
      return;
    }
    if (button?.dataset.goStep) { showStep(button.dataset.goStep); renderButtons(); return; }
    if (button?.dataset.proxy) { if (!$(button.dataset.proxy)?.disabled) $(button.dataset.proxy).click(); return; }
    if (button?.dataset.openJob) { if (state.selectedJobId !== button.dataset.openJob) await run('작업 선택 실패', () => api.selectJob(button.dataset.openJob)); switchTab('hits'); return; }
    if (button?.dataset.cancelAnalysis) { await run('분석 취소 실패', () => api.cancelAnalysis()); return; }
    if (button?.id === 'clear-search-selection') { searchSelection.clear(); renderSearch(); renderButtons(); return; }
    if (button?.id === 'clear-search-results') { if (!searchActive()) { resetSearch(); renderSearch(); renderButtons(); } return; }
    if (button?.id === 'clear-hit-selection') { selectHit(null, false); return; }
    if (button?.id === 'dismiss-notice') { if (localNotice) localNotice = null; else dismissedNotice = noticeText(state.notice); renderNotice(); return; }
    if (button?.id === 'install-integration') await run('Unity 연동 설치 실패', () => api.installIntegration());
    if (button?.id === 'use-name-search') { $('search-mode').value = 'name'; await cancelSearch(''); $('search-advanced').open = true; $('animation-query').focus(); }
    if (button?.id === 'add-search-results') {
      const generation = searchGeneration;
      const result = await run('작업 추가 실패', () => api.addJobs([...searchSelection].map(index => searchResults[index])));
      if (result !== undefined && generation === searchGeneration) { resetSearch(); renderSearch(); }
    }
    if (button?.dataset.removeJob) { await run('작업 제거 실패', () => api.removeJob(button.dataset.removeJob)); return; }
    const card = event.target.closest('[data-job]');
    if (card && !button) await run('작업 선택 실패', () => api.selectJob(card.dataset.job));
    if (button?.id === 'add-hit') {
      const selected = job();
      if (!selected) return;
      const start = clamp(currentTime, 0, Math.max(0, duration(selected) - .001));
      const next = { id: crypto.randomUUID(), start: Math.round(start * 1000) / 1000, end: Math.round(Math.min(duration(selected), start + .12) * 1000) / 1000, sourceIndex: -1, reason: '사용자가 추가한 구간', uncertain: false };
      selectedWindowId = next.id;
      await patchWindows([...windows(selected), next]);
    }
    if (button?.dataset.restoreVersion) { preview = null; overrideFields = []; await run('이전 결과 되돌리기 실패', () => api.restoreVersion(job().id, button.dataset.restoreVersion)); }
    if (button?.dataset.deleteHit) await patchWindows(windows(job()).filter(window => window.id !== button.dataset.deleteHit));
    const hitCard = event.target.closest('[data-hit-card]');
    // 선택된 구간 카드를 다시 누르면 선택 해제
    if (hitCard && !event.target.closest('input,select,button')) selectHit(hitCard.dataset.hitCard === selectedWindowId ? null : hitCard.dataset.hitCard);
    if (button?.id === 'go-save') switchTab('save');
    if (button?.id === 'go-timings') { switchTab('hits'); $('attack-timings')?.scrollIntoView({ block: 'start' }); }
    if (button?.dataset.applyTiming || button?.id === 'apply-all-timing-suggestions') {
      const selected = job(), proposed = suggestedValues(selected);
      const kinds = button.dataset.applyTiming ? [button.dataset.applyTiming] : Object.keys(timingPaths).filter(kind => kind !== 'comboTransition' || comboApplicable(selected));
      const context = button.dataset.applyTiming ? {} : proposed;
      const error = kinds.map(kind => suggestionError(selected, kind, context)).find(Boolean);
      if (error) showNotice(error, 'error');
      else await patchJob({ timeOverrides: timingOverrides(selected, Object.fromEntries(kinds.map(kind => [kind, proposed[kind]]))) });
    }
    if (button?.dataset.saveMode) await patchJob({ mode: button.dataset.saveMode, reviewed: false });
    if (button?.dataset.revealAsset) await run('에셋 열기 실패', () => api.revealAsset(button.dataset.revealAsset), false);
    if (button?.id === 'preview-change') {
      const selected = job();
      if (!selected) return;
      const beforeProject = projectIdentity(state.projectPath);
      const beforeFingerprint = fingerprint(selected);
      const result = await run('변경 내용 확인 실패', () => api.previewChange({ jobId: selected.id, mode: selected.mode || 'update', sourceGuid: selected.sourceGuid, actionPath: selected.actionPath, group: selected.group, templatePath: selected.templatePath, copy: Boolean(selected.copy), outputFolder: selected.outputFolder, timeOverrides: selected.timeOverrides || [] }));
      if (result && projectIdentity(state.projectPath) === beforeProject && job()?.id === selected.id && fingerprint(job()) === beforeFingerprint) {
        preview = result;
        overrideFields = [...(Array.isArray(result.editableTimeSettings) ? result.editableTimeSettings : []), ...(Array.isArray(result.requiredTimeOverrides) ? result.requiredTimeOverrides : [])];
        previewJobId = selected.id;
        previewFingerprint = fingerprint(job());
        renderSave(); renderFooter(); renderButtons();
      }
    }
    if (button?.id === 'apply-change' && preview?.canApply && job()?.reviewed) {
      const changeId = preview.changeId;
      const result = await run('변경 저장 실패', () => api.applyChange(changeId));
      if (result !== undefined) { preview = null; showNotice('검토한 공격 데이터를 저장했습니다.', 'success'); renderSave(); renderFooter(); renderButtons(); }
    }
  });

  document.addEventListener('change', async event => {
    const input = event.target;
    moveOn();
    if (input.dataset.result !== undefined) {
      const index = Number(input.dataset.result);
      if (input.checked) searchSelection.add(index); else searchSelection.delete(index);
      renderSearch();
    }
    if (input.id === 'job-switch' && input.value && input.value !== state.selectedJobId) await run('작업 선택 실패', () => api.selectJob(input.value));
    if (input.id === 'actor-select') { const actorId = input.value; weaponPicked = false; autoWeaponId = ''; await cancelSearch(''); await run('캐릭터 선택 실패', () => api.updateSettings({ actorId, weaponId: '', weaponBone: '' })); }
    if (input.id === 'weapon-select') { weaponPicked = true; await run('무기 선택 실패', () => api.updateSettings({ weaponId: input.value })); }
    if (input.id === 'weapon-bone') await run('무기 위치 변경 실패', () => api.updateSettings({ weaponBone: input.value.trim() }));
    if (input.dataset.hitInput) {
      if (input.value === '' || !Number.isFinite(Number(input.value))) { showNotice('유효한 시간을 숫자로 입력해 주세요.', 'error'); renderHits(); return; }
      const changed = windows(job()).map(window => window.id === input.dataset.hitInput ? { ...window, [input.dataset.boundary]: Number(input.value), uncertain: false } : window);
      await patchWindows(changed);
    }
    if (input.dataset.hitSource) await patchWindows(windows(job()).map(window => window.id === input.dataset.hitSource ? { ...window, sourceIndex: Number(input.value) } : window));
    if (input.id === 'reviewed-check' || input.id === 'save-reviewed-check') await patchJob({ reviewed: input.checked });
    if (input.id === 'source-select') await patchJob({ sourceGuid: input.value, actionPath: '', templatePath: '', group: 'combo', reviewed: false });
    if (input.id === 'group-select' && input.value) await patchJob({ group: input.value, reviewed: false });
    if (input.id === 'target-select' || input.id === 'template-select') {
      const selected = job();
      const target = (state.targets || []).find(item => item.sourceGuid === selected?.sourceGuid && item.actionPath === input.value);
      const mapped = windows(selected).map((window, index) => ({ ...window, sourceIndex: target?.windows?.[index]?.sourceIndex ?? (index < (target?.windows?.length || 0) ? index : -1) }));
      await patchJob({ [input.id === 'target-select' ? 'actionPath' : 'templatePath']: input.value, windows: mapped, reviewed: false });
    }
    if (input.id === 'copy-check') await patchJob({ copy: input.checked });
    if (input.id === 'output-folder') await patchJob({ outputFolder: input.value.trim() });
    if (input.dataset.timeOverride) {
      if (input.dataset.timingKind && (!timingEnabled() || lockedJob(job()))) return;
      if (input.value === '' || !Number.isFinite(Number(input.value))) { showNotice('시간을 숫자로 입력해 주세요.', 'error'); return; }
      await patchJob({ timeOverrides: [...(job()?.timeOverrides || []).filter(item => item.path !== input.dataset.timeOverride), { path: input.dataset.timeOverride, value: Number(input.value) }] });
    }
  });

  $('timeline').addEventListener('pointerdown', event => {
    const selected = job();
    if (!selected || !duration(selected)) return;
    const marker = event.target.closest('[data-timing-marker]');
    if (marker) {
      if (!timingEnabled() || lockedJob(selected) || marker.disabled) return;
      event.preventDefault(); stopPlayback();
      drag = { kind: marker.dataset.timingMarker, value: timingValue(selected, marker.dataset.timingMarker), rect: $('timeline').getBoundingClientRect(), jobId: selected.id };
      $('timeline').setPointerCapture(event.pointerId);
      return;
    }
    const windowElement = event.target.closest('[data-window]');
    const edge = event.target.dataset.edge;
    if (windowElement && edge && !lockedJob(selected)) {
      event.preventDefault();
      stopPlayback();
      selectedWindowId = windowElement.dataset.window;
      drag = { id: selectedWindowId, edge, next: windows(selected).map(window => ({ ...window })), rect: $('timeline').getBoundingClientRect(), jobId: selected.id };
      $('timeline').setPointerCapture(event.pointerId);
      return;
    }
    if (windowElement) { selectHit(windowElement.dataset.window === selectedWindowId ? null : windowElement.dataset.window); return; }
    stopPlayback();
    const rect = $('timeline').getBoundingClientRect();
    currentTime = clamp((event.clientX - rect.left) / rect.width * duration(selected), 0, duration(selected));
    updateFrame();
  });
  $('timeline').addEventListener('pointermove', event => {
    if (!drag || drag.jobId !== job()?.id) return;
    const total = duration(job());
    const time = Math.round(clamp((event.clientX - drag.rect.left) / drag.rect.width * total, 0, total) * 1000) / 1000;
    if (drag.kind) {
      const min = drag.kind === 'actionEnd' ? Math.max(.001, lastHitEnd(job()), comboApplicable(job()) ? timingValue(job(), 'comboTransition') : 0) : 0;
      const max = drag.kind === 'actionEnd' ? total : Math.min(total, timingValue(job(), 'actionEnd'));
      drag.value = clamp(time, Math.min(min, max), max);
      const marker = document.querySelector(`[data-timing-marker="${drag.kind}"]`);
      if (marker) { marker.style.left = `${drag.value / total * 100}%`; marker.querySelector('span').textContent = `${drag.kind === 'actionEnd' ? '종료' : '콤보'} ${seconds(drag.value)}`; }
      currentTime = drag.value; updateFrame(); return;
    }
    const hit = drag.next.find(window => window.id === drag.id);
    hit[drag.edge] = drag.edge === 'start' ? clamp(time, 0, number(hit.end) - .001) : clamp(time, number(hit.start) + .001, total);
    hit.uncertain = false;
    currentTime = hit[drag.edge];
    const element = Array.from($('timeline-windows').children).find(child => child.dataset.window === hit.id);
    if (element) { element.style.left = `${number(hit.start) / total * 100}%`; element.style.width = `${(number(hit.end) - number(hit.start)) / total * 100}%`; }
    updateFrame();
  });
  const finishDrag = async () => {
    if (!drag) return;
    const completed = drag;
    drag = null;
    if (completed.jobId === job()?.id) {
      if (completed.kind) await patchJob({ timeOverrides: timingOverrides(job(), { [completed.kind]: completed.value }) });
      else await patchWindows(completed.next);
    }
  };
  $('timeline').addEventListener('pointerup', finishDrag);
  $('timeline').addEventListener('pointercancel', () => { drag = null; renderTimeline(); });
  document.addEventListener('keydown', event => {
    const marker = event.target.closest('[data-timing-marker]');
    if (marker && ['ArrowLeft', 'ArrowRight'].includes(event.key) && !marker.disabled) {
      event.preventDefault();
      const kind = marker.dataset.timingMarker, selected = job();
      const min = kind === 'actionEnd' ? Math.max(.001, lastHitEnd(selected), comboApplicable(selected) ? timingValue(selected, 'comboTransition') : 0) : 0;
      const max = kind === 'actionEnd' ? duration(selected) : Math.min(duration(selected), timingValue(selected, 'actionEnd'));
      const value = clamp(Math.round((timingValue(selected, kind) + (event.key === 'ArrowRight' ? 1 : -1) / 60) * 1000) / 1000, Math.min(min, max), max);
      patchJob({ timeOverrides: timingOverrides(selected, { [kind]: value }) }); return;
    }
    if (event.target.closest('input,select,textarea,button,[contenteditable="true"]')) return;
    if (event.key === 'Enter' && event.target.dataset.job) { run('작업 선택 실패', () => api.selectJob(event.target.dataset.job)); return; }
    if (event.code === 'Space') { event.preventDefault(); togglePlayback(); }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); stepFrame(event.key === 'ArrowLeft' ? -1 : 1); }
  });

  render();
  if (!api) showNotice('데스크톱 연결을 찾을 수 없습니다. AutoHitTimer 앱을 통해 실행해 주세요.', 'error');
  else {
    const unsubscribes = [
      api.onState(acceptState),
      api.onNavigate?.(followNavigation),
      api.onVisibility?.(visible => { if (visible === false) stopPlayback(); }),
    ];
    window.addEventListener('beforeunload', () => {
      navigationGeneration++;
      stopPlayback();
      for (const unsubscribe of unsubscribes) if (typeof unsubscribe === 'function') unsubscribe();
    });
    run('앱 상태를 불러오지 못했습니다', refreshState, false);
  }
})();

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
