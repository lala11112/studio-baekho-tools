'use strict';
const { EventEmitter } = require('node:events');
const { randomUUID } = require('node:crypto');
const { ProjectClient } = require('./project-client.cjs');
const { AiRouter } = require('./ai.cjs');
const { fault, newJob, validateWindows, frameChunks, refinementTimes, mergeWindows, sampleFramesByTime, timingBracket, reviewTimingSuggestions } = require('./domain.cjs');

const MAX_VERSIONS = 5;
/** Everything a re-analysis replaces; enough to put the job back exactly as it was. */
const RESULT_FIELDS = ['windows', 'frames', 'analysisStatus', 'analysisNotes', 'contextKey', 'timeOverrides', 'timingSuggestions', 'timingError', 'clip', 'duration', 'sessionId', 'model'];
function archiveVersion(job, result = job) {
  const value = structuredClone({ windows: result.windows, frames: result.frames, analysisStatus: result.analysisStatus, contextKey: result.contextKey,
    timeOverrides: result.timeOverrides || [], timingSuggestions: result.timingSuggestions || null, timingError: result.timingError || '' });
  // savedUtc identifies a version, so two archives in the same millisecond must still differ.
  let stamp = Date.now();
  while (job.versions.some(version => version.savedUtc === new Date(stamp).toISOString())) stamp++;
  job.versions.push({ savedUtc: new Date(stamp).toISOString(), ...value });
  if (job.versions.length > MAX_VERSIONS) job.versions.shift();
}
// What a review of one attack is about. The Unity snapshot covers the whole attack asset and Animator, so saving
// one attack changes it for every other attack in the same asset even though their own values stay the same.
const targetDetails = target => JSON.stringify(Object.keys(target).filter(key => key !== 'snapshot' && key !== 'label').sort().map(key => [key, target[key]]));
// Steps after pressing 'Unity 연동 업데이트', shown wherever saving waits for that update.
const UPDATE_STEPS = '1단계 ‘Unity 연동 업데이트’ → Unity 창 클릭(새로고침·컴파일 기다리기) → ‘새로고침’';
const EDITABLE = new Set(['windows', 'reviewed', 'sourceGuid', 'actionPath', 'mode', 'group', 'templatePath', 'copy', 'outputFolder', 'timeOverrides', 'stateName']);
class Controller extends EventEmitter {
  constructor({ store, clientFactory = project => new ProjectClient(project), ai = new AiRouter(), install } = {}) {
    super(); this.store = store; this.clientFactory = clientFactory; this.ai = ai; this.install = install;
    this.state = { projectPath: '', connection: { ready: false, message: 'Unity 프로젝트를 선택하세요.' }, ai: { available: false, authenticated: false, label: 'AI 확인 전', selection: ai.provider || '' },
      actors: [], actorId: '', sources: [], targets: [], groups: [], capabilities: {}, jobs: [], selectedJobId: '', settings: {}, busy: false, notice: '', search: { busy: false, progressText: '' } };
    this.preview = null; this.previewRevision = 0; this.abortController = null; this.applying = false; this.queuePromise = null;
    this.searchAbortController = null; this.searchPromise = null;
    this.clearable = null;
  }
  /**
   * Notices that only report a step clear once the person moves on ('next') or Unity answers again ('refresh').
   * Every other notice stays until it is dismissed. A notice written directly to state is never cleared here.
   */
  setNotice(message, clears = '') { this.state.notice = message || ''; this.clearable = message && clears ? { message, clears } : null; }
  clearNotice(trigger) {
    const { message, clears } = this.clearable || {};
    if (message && this.state.notice === message && (clears === 'next' || clears === trigger)) this.setNotice('');
  }
  changed(persist = true) {
    if (persist && this.state.projectPath) this.store.save(this.state.projectPath, { settings: this.state.settings, jobs: this.state.jobs, selectedJobId: this.state.selectedJobId });
    this.emit('state', this.state); return this.state;
  }
  idle() { if (this.state.busy || this.applying) throw fault('진행 중인 작업이 끝난 뒤 변경하세요.', 'BUSY'); }
  invalidatePreview() { this.preview = null; this.previewRevision++; }
  job(id = this.state.selectedJobId) { const job = this.state.jobs.find(item => item.id === id); if (!job) throw fault('작업을 선택하세요.'); return job; }
  saveResolved(job) { if (job.pendingSave) throw fault('이전 저장의 결과를 확인 중입니다. Unity 연결을 복구한 뒤 다시 시도하세요.', 'SAVE_PENDING'); }
  saved(job, result) {
    job.status = 'saved'; job.savedAssets = result.assets || []; job.savedUtc = new Date().toISOString();
    job.progressText = result.summary || '저장 완료'; job.error = ''; job.pendingSave = null;
    if (!job.copy && result.actionPath) { job.actionPath = result.actionPath; job.mode = 'update'; }
  }
  connected() { if (!this.client || !this.state.connection.ready) throw fault('Unity 연결과 편집 모드를 확인하세요.', 'UNITY_DISCONNECTED'); return this.client; }
  jobTarget(job) {
    const actionPath = job.mode === 'register' ? job.templatePath : job.actionPath;
    return this.state.targets.find(item => item.sourceGuid === job.sourceGuid && item.actionPath === actionPath);
  }
  setTarget(job, target) { job.expectedSnapshot = target?.snapshot || ''; job.expectedTarget = target ? targetDetails(target) : ''; }
  /** Follow the attack data in Unity. A review is released only when this attack's own values changed. */
  syncTarget(job) {
    // Work captured with another character or weapon cannot be saved now; it is compared when they are chosen again.
    if (job.pendingSave || job.contextKey && job.contextKey !== this.contextKey()) return;
    const target = this.jobTarget(job);
    if (!target?.snapshot) return;
    if (job.expectedSnapshot && job.expectedSnapshot !== target.snapshot) {
      this.invalidatePreview();
      if (job.expectedTarget !== targetDetails(target)) {
        job.reviewed = false;
        this.setNotice('Unity의 최신 공격 데이터를 불러왔습니다. 히트 대응과 시간 설정을 다시 확인하세요.', 'next');
      }
    }
    this.setTarget(job, target);
  }
  contextKey() { return [this.state.actorId, this.state.settings.weaponId || '', this.state.settings.weaponBone || ''].join('|'); }
  async connectProject(projectPath) {
    this.idle(); const client = this.clientFactory(projectPath); const saved = this.store.load(client.projectPath);
    this.cancelAnimationSearch();
    this.client = client; this.invalidatePreview();
    Object.assign(this.state, { projectPath: client.projectPath, settings: saved.settings || {}, jobs: saved.jobs || [], selectedJobId: saved.selectedJobId || '',
      actors: [], sources: [], targets: [], groups: [], capabilities: {}, actorId: saved.settings?.actorId || '', connection: client.heartbeat() });
    this.setNotice(saved.recoveryError || '');
    this.store.savePreferences({ ...(this.store.preferences?.() || {}), projectPath: client.projectPath }); this.changed();
    await this.refreshCatalog(); return this.state;
  }
  async refreshCatalog() {
    // Ignore a status that finished after the user picked another AI engine.
    const current = value => !this.ai.provider || !value?.selection || value.selection === this.ai.provider;
    if (!this.client) { const value = await this.ai.status(); if (current(value)) this.state.ai = value; return this.changed(false); }
    this.state.connection = this.client.heartbeat(); this.state.capabilities = {}; this.changed(false);
    const aiPromise = this.ai.status().then(value => { if (current(value)) this.state.ai = value; this.changed(false); });
    try {
      if (this.state.connection.ready) {
        const actorResult = await this.client.command('actors'); this.state.actors = actorResult.actors || [];
        // Unity answered, so an install request or an earlier refresh failure is no longer current.
        this.clearNotice('refresh');
        if (!this.state.actors.some(actor => actor.id === this.state.actorId)) {
          this.cancelAnimationSearch();
          this.invalidatePreview();
          this.state.actorId = this.state.actors.length === 1 ? this.state.actors[0].id : '';
          this.state.settings.actorId = this.state.actorId;
        }
        if (this.state.actorId) {
          const result = await this.client.command('targets', { actorId: this.state.actorId, adapterId: 'four-tiger-sword' });
          this.state.sources = result.sources || []; this.state.targets = result.targets || []; this.state.groups = result.groups || [];
          this.state.capabilities = { attackTiming: result.capabilities?.attackTiming === true };
          for (const job of this.state.jobs) this.syncTarget(job);
        } else { this.state.sources = []; this.state.targets = []; this.state.groups = []; this.state.capabilities = {}; }
      }
    } catch (error) { this.setNotice(error.message, 'refresh'); }
    await aiPromise; return this.changed();
  }
  poll() {
    if (!this.client) return;
    const next = this.client.heartbeat();
    if (next.ready !== this.state.connection.ready || next.message !== this.state.connection.message) {
      this.state.connection = next; this.changed(false);
    }
    if (this.applying || this.recovering || !next.ready) return;
    const pending = this.state.jobs.filter(item => item.pendingSave?.requestId);
    if (!pending.length) return;
    this.recovering = true;
    this.recoveryPromise = this.reconcileSaves(this.client, pending)
      .catch(error => { this.setNotice(error.message); this.changed(false); })
      .finally(() => { this.recovering = false; });
  }
  async reconcileSaves(client, jobs) {
    const recovered = [];
    for (const job of jobs) {
      if (this.client !== client) return;
      const pending = job.pendingSave;
      if (!pending) continue;
      const receipt = client.response(pending.requestId);
      if (receipt.complete && !receipt.error) { this.saved(job, receipt.result); recovered.push(job); }
      else {
        if (client.requestOutstanding?.(pending.requestId)) continue;
        // A bridge error after a crash does not prove the adapter failed to save.
        // Query its durable journal without reissuing the mutation.
        const status = await client.command('saveStatus', { adapterId: 'four-tiger-sword', changeId: pending.changeId });
        if (this.client !== client || job.pendingSave !== pending) return;
        if (status.status === 'complete') { this.saved(job, status.result); recovered.push(job); }
        else if (['preview', 'rolled-back'].includes(status.status)) {
          job.pendingSave = null; job.error = status.error || receipt.error || '이전 저장은 적용되지 않았습니다. 변경 내용을 다시 확인한 뒤 저장하세요.';
          job.progressText = '이전 저장 미적용 확인';
        } else {
          const message = '저장 복구가 필요합니다. Unity의 Tools → Studio Baekho → Auto Hit Timer → Recover Interrupted Save를 확인하세요.';
          if (job.error === message) continue;
          job.error = message; job.progressText = 'Unity 저장 복구 대기';
        }
      }
      this.changed();
    }
    if (!recovered.length) return;
    await this.refreshCatalog();
    if (this.client !== client) return;
    for (const job of recovered) if (!job.copy && job.status === 'saved')
      this.setTarget(job, this.state.targets.find(target => target.sourceGuid === job.sourceGuid && target.actionPath === job.actionPath));
    this.changed();
  }
  async updateSettings(patch) {
    this.idle();
    const old = this.contextKey();
    for (const key of ['actorId', 'weaponId', 'weaponBone']) if (key in patch) this.state.settings[key] = String(patch[key] || '');
    this.state.actorId = this.state.settings.actorId || '';
    if (old !== this.contextKey()) { this.cancelAnimationSearch(); this.invalidatePreview(); }
    this.changed(); return this.refreshCatalog();
  }
  async setAiProvider(provider) {
    this.idle();
    if (this.state.search?.busy) throw fault('자연어 검색이 끝난 뒤 AI 엔진을 변경하세요.', 'BUSY');
    if (typeof this.ai.setProvider !== 'function') throw fault('AI 엔진을 변경할 수 없습니다.', 'AI_UNAVAILABLE');
    const selection = this.ai.setProvider(provider);
    this.store.savePreferences({ ...(this.store.preferences?.() || {}), aiProvider: selection });
    this.state.ai = { available: false, authenticated: false, label: 'AI 확인 중', selection, providers: this.state.ai?.providers };
    this.changed(false);
    const status = await this.ai.status();
    if (this.ai.provider === selection) this.state.ai = status;
    return this.changed(false);
  }
  async installIntegration() {
    this.idle(); if (!this.client) throw fault('먼저 Unity 프로젝트를 선택하세요.');
    const result = await this.install(this.state.projectPath);
    this.setNotice(result.message, 'next'); this.changed(); return result;
  }
  async searchAnimations(query, options = {}) {
    this.idle(); const client = this.connected();
    if (typeof query !== 'string' || !query.trim() || query.length > 600)
      throw fault('찾고 싶은 동작이나 이름을 1~600자로 입력하세요.');
    if (!options || typeof options !== 'object' || Array.isArray(options)) throw fault('검색 방식을 확인하세요.');
    const mode = options.mode || 'semantic';
    if (!['semantic', 'name'].includes(mode)) throw fault('검색 방식을 확인하세요.');
    this.cancelAnimationSearch();
    const abort = new AbortController(), actorId = this.state.actorId;
    this.searchAbortController = abort;
    const check = () => {
      if (abort.signal.aborted || this.client !== client || this.state.actorId !== actorId)
        throw fault('애니메이션 검색을 취소했습니다.', 'CANCELLED');
    };
    const progress = message => { check(); this.state.search = { busy: true, progressText: message }; this.changed(false); };
    progress('Unity에서 애니메이션 목록을 불러오고 있습니다…');
    const promise = this.findAnimations(query.trim(), mode, client, actorId, abort.signal, check, progress)
      .finally(() => {
        if (this.searchAbortController === abort) {
          this.searchAbortController = null; this.searchPromise = null;
          this.state.search = { busy: false, progressText: '' }; this.changed(false);
        }
      });
    this.searchPromise = promise;
    return promise;
  }
  async findAnimations(query, mode, client, actorId, signal, check, progress) {
    const clips = [], seen = new Set(); let offset = 0;
    for (;;) {
      check();
      const page = await client.command('search', { query: mode === 'name' ? query : '', actorId, offset, limit: 300 }, { signal, timeoutMs: 120000 });
      check();
      if (!page || !Array.isArray(page.clips) || typeof page.truncated !== 'boolean')
        throw fault('Unity 애니메이션 목록을 읽지 못했습니다.', 'INVALID_RESPONSE');
      for (const clip of page.clips) {
        if (!clip || typeof clip.guid !== 'string' || !/^-?\d+$/.test(String(clip.localId)) || typeof clip.name !== 'string' || !Number.isFinite(clip.length))
          throw fault('Unity 애니메이션 정보가 유효하지 않습니다.', 'INVALID_RESPONSE');
        const key = JSON.stringify([clip.guid, String(clip.localId), clip.stateName || '']);
        if (!seen.has(key)) { seen.add(key); clips.push(clip); }
      }
      if (!page.truncated) break;
      if (!Number.isSafeInteger(page.nextOffset) || page.nextOffset !== offset + page.clips.length || page.nextOffset <= offset)
        throw fault('전체 애니메이션 검색을 위해 Unity 연결 모듈을 설치 / 복구한 뒤 다시 검색하세요.', 'SEARCH_CATALOG_INCOMPLETE');
      offset = page.nextOffset;
      progress(`Unity 애니메이션 ${clips.length}개 확인 · 나머지 목록을 불러오고 있습니다…`);
    }
    if (mode === 'name') return { clips, mode, searchedCount: clips.length, truncated: false,
      summary: clips.length ? `이름·상태·경로와 일치하는 후보 ${clips.length}개` : '일치하는 애니메이션이 없습니다.' };
    if (!clips.length) return { clips: [], mode, searchedCount: 0, truncated: false, summary: '프로젝트에 검색할 애니메이션이 없습니다.' };
    if (typeof this.ai.rankAnimations !== 'function') throw fault('AI 자연어 검색을 사용할 수 없습니다. 이름 검색을 이용하세요.', 'AI_UNAVAILABLE');
    let candidates = clips, ranked = [], model, pass = 0, narrowed = false;
    for (;;) {
      ranked = [];
      for (let start = 0; start < candidates.length; start += 160) {
        check();
        const batch = candidates.slice(start, start + 160);
        progress(`${pass ? 'AI가 추천 후보의 순서를 비교하고 있습니다' : 'AI가 동작 설명과 비교하고 있습니다'} · ${Math.floor(start / 160) + 1}/${Math.ceil(candidates.length / 160)} (${candidates.length}개 후보)`);
        const result = await this.ai.rankAnimations({ query, clips: batch }, { signal });
        check(); model = result.model;
        for (const match of result.matches) ranked.push({ ...batch[match.index], searchScore: match.score, searchReason: match.reason });
      }
      narrowed ||= ranked.length > 20;
      // Scores from independent batches are not calibrated. Compare their finalists
      // together, recursively reducing very large catalogs, before presenting an order.
      if (candidates.length <= 160 || ranked.length <= 1) break;
      candidates = ranked; pass++;
    }
    const results = ranked.sort((a, b) => b.searchScore - a.searchScore).slice(0, 20);
    return { clips: results, mode, model, searchedCount: clips.length, truncated: narrowed,
      summary: results.length ? `${clips.length}개 후보 중 설명과 가까운 ${results.length}개를 추천합니다. 이름·상태·경로를 바탕으로 추정했으므로 실제 동작은 미리보기로 확인하세요.` :
        `${clips.length}개 후보에서 설명과 가까운 동작을 찾지 못했습니다. 무기나 동작을 달리 설명하거나 이름 검색을 이용하세요.` };
  }
  cancelAnimationSearch() { this.searchAbortController?.abort(); return { cancelled: true }; }
  async importFiles(paths) {
    this.idle(); const client = this.connected();
    if (!Array.isArray(paths) || !paths.length || paths.length > 100) throw fault('애니메이션 파일을 1~100개 선택하세요.');
    const clips = [];
    for (const path of paths) { const result = await client.command('import', { path, actorId: this.state.actorId }, { timeoutMs: 120000 }); clips.push(...(result.clips || [])); }
    return { clips };
  }
  addJobs(clips) {
    this.idle(); if (!Array.isArray(clips) || !clips.length || clips.length > 100 || this.state.jobs.length + clips.length > 300) throw fault('작업은 한 번에 100개, 프로젝트당 300개까지 추가할 수 있습니다.');
    const added = clips.map(newJob); this.state.jobs.push(...added); this.state.selectedJobId = added[0].id;
    this.clearNotice('next'); return this.changed();
  }
  /** Swaps in an archived result. The current one is archived first, so this can be undone the same way. */
  restoreVersion(id, savedUtc) {
    this.idle(); const job = this.job(id); this.saveResolved(job);
    const version = (job.versions || []).find(value => value.savedUtc === savedUtc);
    if (!version) throw fault('되돌릴 이전 결과를 찾을 수 없습니다.');
    const windows = validateWindows(version.windows || [], job.duration);
    job.versions = job.versions.filter(value => value !== version);
    if (job.windows.length || job.frames.length) archiveVersion(job);
    const value = structuredClone(version);
    Object.assign(job, { windows, analysisStatus: value.analysisStatus || '', contextKey: value.contextKey || '', timeOverrides: value.timeOverrides || [],
      timingSuggestions: value.timingSuggestions || null, timingError: value.timingError || '', reviewed: false, error: '', status: 'review',
      progressText: '이전 결과로 되돌렸습니다. 저장 전 다시 확인하세요.' });
    if (value.frames?.length) job.frames = value.frames;
    this.syncTarget(job);
    this.invalidatePreview(); this.preview = null;
    return this.changed();
  }
  selectJob(id) { this.job(id); this.state.selectedJobId = id; this.invalidatePreview(); this.clearNotice('next'); return this.changed(); }
  updateJob(id, patch) {
    if (this.applying) throw fault('저장 중에는 편집할 수 없습니다.');
    const job = this.job(id);
    this.saveResolved(job);
    if (['capturing', 'analyzing'].includes(job.status)) throw fault('이 작업의 분석이 끝난 뒤 편집하세요.');
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw fault('편집 내용이 올바르지 않습니다.');
    for (const key of Object.keys(patch)) if (!EDITABLE.has(key)) throw fault('지원하지 않는 편집 항목입니다.');
    const changed = Object.keys(patch).some(key => key !== 'reviewed');
    if (patch.windows) patch = { ...patch, windows: validateWindows(patch.windows, job.duration) };
    if ('mode' in patch && !['update', 'register'].includes(patch.mode)) throw fault('저장 모드가 올바르지 않습니다.');
    if ('group' in patch && !['combo', 'air', 'counter', 'skill', 'ultimate'].includes(patch.group)) throw fault('공격 종류가 올바르지 않습니다.');
    if ('copy' in patch && typeof patch.copy !== 'boolean') throw fault('저장 옵션이 올바르지 않습니다.');
    if ('reviewed' in patch && typeof patch.reviewed !== 'boolean') throw fault('검토 상태가 올바르지 않습니다.');
    for (const key of ['sourceGuid', 'actionPath', 'templatePath', 'outputFolder', 'stateName']) if (key in patch && (typeof patch[key] !== 'string' || patch[key].length > 600)) throw fault('입력 길이를 확인하세요.');
    if ('timeOverrides' in patch && (!Array.isArray(patch.timeOverrides) || patch.timeOverrides.length > 64 ||
        patch.timeOverrides.some(item => !item || typeof item.path !== 'string' || !Number.isFinite(item.value)) ||
        new Set(patch.timeOverrides.map(item => item.path)).size !== patch.timeOverrides.length)) throw fault('시간 보정값을 확인하세요.');
    const targetChanged = ['sourceGuid', 'actionPath', 'mode', 'group', 'templatePath'].some(key => key in patch && patch[key] !== job[key]);
    // Time values chosen before any target was picked (e.g. applied AI suggestions) belong to this attack and are kept.
    // Moving to a different attack starts over, and the person is told why the edited values are gone.
    const hadTarget = Boolean(job.sourceGuid && (job.mode === 'register' ? job.templatePath : job.actionPath));
    let clearedTimes = false;
    if (targetChanged && !('timeOverrides' in patch) && hadTarget) {
      clearedTimes = (job.timeOverrides || []).length > 0;
      patch = { ...patch, timeOverrides: [] };
    }
    Object.assign(job, patch);
    this.invalidatePreview();
    if (changed) { job.reviewed = false; this.preview = null; if (job.status === 'saved') job.status = 'review'; }
    const target = this.state.targets.find(value => value.sourceGuid === job.sourceGuid && value.actionPath === (job.mode === 'register' ? job.templatePath : job.actionPath));
    if (targetChanged) this.setTarget(job, target);
    if (clearedTimes) this.setNotice('다른 공격으로 바꿔서 직접 고친 시간 값을 비웠습니다. AI 제안은 다시 적용할 수 있습니다.', 'next');
    return this.changed();
  }
  removeJob(id) { this.idle(); this.saveResolved(this.job(id)); this.state.jobs = this.state.jobs.filter(job => job.id !== id); if (this.state.selectedJobId === id) this.state.selectedJobId = this.state.jobs[0]?.id || ''; this.preview = null; return this.changed(); }
  analyzeJobs(ids) {
    this.idle(); this.connected(); if (!this.state.actorId) throw fault('미리보기 캐릭터를 선택하세요.');
    if (!Array.isArray(ids) || !ids.length) throw fault('분석할 작업을 선택하세요.');
    const jobs = [...new Set(ids)].map(id => this.job(id));
    jobs.forEach(job => this.saveResolved(job));
    this.abortController = new AbortController(); this.state.busy = true; this.invalidatePreview(); this.clearNotice('next'); this.changed();
    this.queuePromise = this.runQueue(jobs, this.abortController.signal).finally(() => { this.state.busy = false; this.abortController = null; this.changed(); });
    // Keep the event-driven UI responsive; job failures are recorded in runQueue.
    this.queuePromise.catch(error => { this.setNotice(error.message); this.changed(false); });
    return { started: true };
  }
  async runQueue(jobs, signal) {
    for (const job of jobs) {
      if (signal.aborted) break;
      // Reviewed or hand-edited windows stay in place until the new analysis has a complete result.
      let previous = job.windows.length ? structuredClone(Object.fromEntries(RESULT_FIELDS.map(key => [key, job[key]]))) : null;
      try {
        if (!previous && job.frames.length) archiveVersion(job);
        job.status = 'capturing'; job.error = ''; job.timingError = ''; job.timingSuggestions = null; job.reviewed = false; job.progressText = 'Unity에서 두 시점의 동작 촬영'; this.changed();
        const capture = await this.capture(job, 24, null, signal);
        const context = this.contextKey();
        job.status = 'analyzing'; job.analysisNotes = [];
        if (!previous) { job.contextKey = context; job.windows = []; this.syncTarget(job); }
        this.changed();
        const chunks = frameChunks(job.frames); const candidates = []; let uncertain = false;
        for (let index = 0; index < chunks.length; index++) {
          job.progressText = `AI 전체 동작 분석 ${index + 1}/${chunks.length}`; this.changed();
          const result = await this.ai.analyze({ clip: job.clip, frames: chunks[index] }, { signal });
          candidates.push(...result.windows); uncertain ||= result.status === 'uncertain'; job.analysisNotes.push(result.summary); job.model = result.model;
          if (!previous) job.windows = mergeWindows(candidates, job.duration);
          this.changed();
        }
        let windows = mergeWindows(candidates, job.duration);
        if (windows.length) {
          const times = refinementTimes(windows, job.duration);
          job.progressText = '후보 경계를 60fps로 재촬영'; this.changed();
          await this.capture(job, 60, times, signal, capture.sessionId);
          const refined = [];
          for (let index = 0; index < windows.length; index++) {
            const window = windows[index];
            job.progressText = `AI 타격 경계 확인 ${index + 1}/${windows.length}`; this.changed();
            let frames = job.frames.filter(frame => frame.time >= window.start - 0.17 && frame.time <= window.end + 0.17);
            // Keep all dense boundary frames; sample only the interior when a long strike exceeds the input budget.
            if (frames.length > 96) {
              const boundary = frames.filter(frame => Math.abs(frame.time - window.start) <= 0.17 || Math.abs(frame.time - window.end) <= 0.17);
              const interior = frames.filter(frame => !boundary.includes(frame));
              const slots = Math.max(0, 96 - boundary.length);
              const sampled = slots ? interior.filter((_, item) => item % Math.max(1, Math.ceil(interior.length / slots)) === 0).slice(0, slots) : [];
              frames = [...boundary.slice(0, 96), ...sampled].sort((a, b) => a.time - b.time);
            }
            const result = await this.ai.analyze({ clip: job.clip, frames, refinement: true, hint: { start: window.start, end: window.end } }, { signal });
            if (result.windows.length > 1) throw fault('경계 확인 결과가 여러 타격으로 나뉘었습니다. 초안을 직접 확인하세요.', 'AI_INVALID_OUTPUT');
            if (result.windows.length) refined.push(result.windows[0]);
            else if (result.status === 'uncertain') refined.push({ ...window, uncertain: true, reason: result.summary });
            uncertain ||= result.status === 'uncertain'; job.analysisNotes.push(result.summary);
          }
          windows = mergeWindows(refined, job.duration);
        }
        if (previous) { archiveVersion(job, previous); job.contextKey = context; previous = null; this.syncTarget(job); }
        job.windows = windows; job.analysisStatus = uncertain || windows.some(item => item.uncertain) ? 'uncertain' : windows.length ? 'hits' : 'no-hit';
        let stopQueue = false;
        try { await this.analyzeTiming(job, signal); }
        catch (error) {
          // Completed hit results and explicit timing edits remain usable if this optional pass fails.
          job.timingError = error.message;
          for (const marker of ['comboTransition', 'actionEnd']) if (job.timingSuggestions?.[marker])
            job.timingSuggestions[marker] = { ...job.timingSuggestions[marker], uncertain: true,
              reason: `${job.timingSuggestions[marker].reason} · 전환 시간 분석이 완료되지 않았습니다.` };
          stopQueue = signal.aborted || ['CANCELLED', 'AI_USAGE_LIMIT', 'AI_AUTH_REQUIRED', 'UNITY_DISCONNECTED', 'TIMEOUT_UNCERTAIN', 'EDITOR_BUSY', 'EDITOR_RELOAD', 'EDITOR_CLOSED', 'PLAY_MODE', 'EXPIRED'].includes(error.code);
        }
        job.status = 'review'; job.progressText = windows.length ? `${windows.length}개 타격 후보 · 확인 후 저장` : '타격 후보 없음 · 전체 동작을 확인하세요.';
        if (signal.aborted) { job.status = 'cancelled'; job.progressText = '분석 취소 · 완료한 히트 결과는 보존했습니다.'; }
        this.changed();
        if (stopQueue) break;
      } catch (error) {
        job.status = signal.aborted || error.code === 'CANCELLED' ? 'cancelled' : 'failed'; job.error = error.message; job.progressText = '';
        if (previous) {
          for (const key of RESULT_FIELDS) { if (previous[key] === undefined) delete job[key]; else job[key] = previous[key]; }
          job.progressText = '다시 분석하기 전 구간을 그대로 유지했습니다.';
        }
        this.changed();
        if (signal.aborted || ['AI_USAGE_LIMIT', 'AI_AUTH_REQUIRED', 'UNITY_DISCONNECTED', 'TIMEOUT_UNCERTAIN', 'EDITOR_BUSY', 'EDITOR_RELOAD', 'EDITOR_CLOSED', 'PLAY_MODE', 'EXPIRED'].includes(error.code)) break;
      }
    }
  }
  async analyzeTiming(job, signal) {
    if (typeof this.ai.analyzeTiming !== 'function') throw fault('전환 시간 AI를 사용할 수 없습니다. 시간을 직접 조정하세요.', 'AI_UNAVAILABLE');
    const globalFrames = sampleFramesByTime(job.frames, 96);
    job.progressText = 'AI 콤보 전환·공격 종료 분석'; this.changed();
    const suggestions = reviewTimingSuggestions(await this.ai.analyzeTiming({ clip: job.clip, frames: globalFrames, windows: job.windows }, { signal }), job.clip, job.windows);
    const publishCandidates = () => {
      // A crash must never turn a partially refined pair into actionable recommendations.
      job.timingSuggestions = reviewTimingSuggestions(suggestions, job.clip, job.windows);
      for (const key of ['comboTransition', 'actionEnd']) if (job.timingSuggestions[key]) {
        job.timingSuggestions[key].uncertain = true;
        job.timingSuggestions[key].reason += ' · 전환 시점 확인 중입니다.';
      }
      this.changed();
    };
    publishCandidates();
    const contextFrames = sampleFramesByTime(globalFrames, 32);
    for (const marker of ['comboTransition', 'actionEnd']) {
      let candidate = suggestions[marker];
      if (!candidate || candidate.uncertain || !Number.isFinite(candidate.time)) continue;
      let bracket = timingBracket(globalFrames, candidate.time);
      // At 120 seconds, one global bracket spans <=153 60fps ticks. A second local pass is sufficient.
      for (let pass = 0; pass < 2; pass++) {
        const ticks = [];
        for (let tick = Math.ceil((bracket.start - 1e-6) * 60); tick <= Math.floor((bracket.end + 1e-6) * 60); tick++)
          ticks.push(Math.max(0, Math.min(job.duration, tick / 60)));
        const times = [...new Set([bracket.start, ...ticks, bracket.end])].sort((a, b) => a - b);
        job.progressText = `AI ${marker === 'comboTransition' ? '콤보 전환' : '공격 종료'} 60fps 확인`; this.changed();
        await this.capture(job, 60, times, signal, job.sessionId);
        const dense = job.frames.filter(frame => frame.time >= bracket.start - 1e-6 && frame.time <= bracket.end + 1e-6);
        const local = sampleFramesByTime(dense, 64);
        // Use current frame identities: recapturing an existing timestamp replaces its frame ID.
        const context = contextFrames.map(frame => job.frames.find(current => Math.abs(current.time - frame.time) < 1e-6) || frame);
        const frames = [...new Map([...context, ...local].map(frame => [frame.id, frame])).values()].sort((a, b) => a.time - b.time);
        const result = await this.ai.analyzeTiming({ clip: job.clip, frames, windows: job.windows, refinement: true,
          hint: { marker, ...bracket, time: candidate.time } }, { signal });
        candidate = result[marker];
        if (Number.isFinite(candidate?.time) && (candidate.time < bracket.start - 1e-6 || candidate.time > bracket.end + 1e-6))
          candidate = { ...candidate, uncertain: true, reason: `${candidate.reason} · 후보 범위를 벗어나 직접 확인이 필요합니다.` };
        suggestions[marker] = candidate; publishCandidates();
        if (!candidate || candidate.uncertain || !Number.isFinite(candidate.time) || dense.length <= 64) break;
        bracket = timingBracket(local, candidate.time);
      }
    }
    job.timingSuggestions = reviewTimingSuggestions(suggestions, job.clip, job.windows);
    for (const marker of ['comboTransition', 'actionEnd']) {
      const item = job.timingSuggestions[marker];
      const frame = Number.isFinite(item?.time) && job.frames.find(value => Math.abs(value.time - item.time) < 1e-6);
      if (frame) item.frameId = frame.id;
    }
    this.changed();
  }
  async capture(job, fps, requestedTimes, signal, sessionId) {
    const times = requestedTimes || [...Array.from({ length: Math.ceil(job.clip.length * fps) }, (_, index) => index / fps), job.clip.length];
    let response;
    for (let start = 0; start < times.length; start += 480) {
      job.progressText = `Unity ${fps}fps 촬영 ${Math.floor(start / 480) + 1}/${Math.ceil(times.length / 480)}`;
      this.changed();
      response = await this.client.command('capture', { actorId: this.state.actorId, weaponId: this.state.settings.weaponId || '', weaponBone: this.state.settings.weaponBone || '',
        clip: job.clip, fps, times: times.slice(start, start + 480), ...(sessionId ? { sessionId } : {}) }, { timeoutMs: 600000, signal });
      this.acceptCapture(job, response, !!requestedTimes || start > 0);
      sessionId = response.sessionId;
      this.changed();
    }
    return response;
  }
  acceptCapture(job, capture, merge = false) {
    if (!capture || !Array.isArray(capture.frames) || !capture.frames.length || !Number.isFinite(capture.duration) || Math.abs(capture.duration - job.clip.length) > 0.002) throw fault('Unity 촬영 결과가 유효하지 않습니다.');
    if (merge && job.clip.sourceFingerprint && capture.clip?.sourceFingerprint !== job.clip.sourceFingerprint) throw fault('촬영 중 애니메이션이 변경되었습니다. 다시 분석하세요.', 'CLIP_CHANGED');
    if (capture.clip) job.clip = { ...job.clip, ...capture.clip };
    const frames = capture.frames.map(frame => {
      if (typeof frame.id !== 'string' || !Number.isFinite(frame.time) || frame.time < 0 || frame.time > capture.duration + 0.001) throw fault('촬영 프레임 시간이 유효하지 않습니다.');
      return { id: frame.id, time: frame.time, path: this.client.mediaPath(frame.path) };
    });
    const byTime = new Map((merge ? job.frames : []).map(frame => [frame.time.toFixed(6), frame]));
    for (const frame of frames) byTime.set(frame.time.toFixed(6), frame);
    job.frames = [...byTime.values()].sort((a, b) => a.time - b.time); job.duration = capture.duration; job.sessionId = capture.sessionId;
  }
  async cancelAnalysis() {
    this.abortController?.abort();
    if (this.client) { try { await this.client.command('cancel', {}, { timeoutMs: 10000 }); } catch (error) { this.setNotice(error.message); } }
    return this.changed(false);
  }
  async previewChange(options = {}) {
    this.idle(); this.connected(); const job = this.job();
    if (job.pendingSave) throw fault('이전 저장의 결과를 확인 중입니다. Unity 연결을 복구하세요. 저장 요청은 재전송하지 않습니다.');
    if (!job.reviewed) throw fault('미리보기와 타격 구간을 확인한 뒤 검토 완료를 표시하세요.');
    if (job.contextKey !== this.contextKey()) throw fault('현재 캐릭터·무기로 동작을 다시 촬영하고 확인하세요.');
    if (!this.state.capabilities.attackTiming) throw fault(`콤보 전환·공격 종료를 저장하려면 Unity 연동 업데이트가 필요해요: ${UPDATE_STEPS}`, 'INTEGRATION_UPDATE_REQUIRED');
    const windows = validateWindows(job.windows, job.duration, { allowEmpty: false });
    const target = this.state.targets.find(value => value.sourceGuid === job.sourceGuid && value.actionPath === (job.mode === 'register' ? job.templatePath : job.actionPath));
    const sameClip = job.mode !== 'register' && target?.currentClip?.guid === job.clip.guid && String(target.currentClip.localId) === String(job.clip.localId);
    const override = name => job.timeOverrides?.find(item => item.path === name)?.value;
    const end = override('Execution.Duration') ?? (sameClip ? target.duration : job.duration);
    const combo = override('Execution.ComboTransitionTime') ?? target?.timeSettings?.find(item => item.path === 'Execution.ComboTransitionTime')?.value;
    if (!Number.isFinite(end) || end <= 0 || end > job.duration + 0.0001 || windows.some(window => window.end > end + 0.0001))
      throw fault('공격 종료는 모든 히트 종료 이후이며 클립 길이 이내여야 합니다.', 'INVALID_ATTACK_TIMING');
    if ((job.mode === 'register' ? job.group : target?.group) === 'combo' && combo != null && (!Number.isFinite(combo) || combo < 0 || combo > end + 0.0001))
      throw fault('콤보 전환은 0초 이상, 공격 종료 이하여야 합니다.', 'INVALID_ATTACK_TIMING');
    if (options.jobId && options.jobId !== job.id) throw fault('선택한 작업이 변경되었습니다.');
    const input = { ...job, windows, actorId: this.state.actorId, adapterId: 'four-tiger-sword' };
    // Never serialize frames or saved versions into a bridge request.
    const payload = {};
    for (const key of ['actorId', 'adapterId', 'clip', 'sourceGuid', 'actionPath', 'mode', 'group', 'templatePath', 'stateName', 'windows', 'timeOverrides', 'copy', 'outputFolder', 'expectedSnapshot']) payload[key] = input[key];
    // Another attack of the same original saved as a copy goes into the copy made before, so one copy holds every
    // reviewed attack instead of one partial copy each. The original stays untouched either way.
    const earlier = this.earlierCopy(job);
    if (earlier) Object.assign(payload, { sourceGuid: earlier.target.sourceGuid, copy: false, expectedSnapshot: earlier.target.snapshot });
    const revision = this.previewRevision, context = this.contextKey();
    const result = await this.client.command('previewChange', payload);
    if (revision !== this.previewRevision || context !== this.contextKey() || this.state.selectedJobId !== job.id || !job.reviewed)
      throw fault('변경 내용을 불러오는 동안 편집 내용이 바뀌었습니다. 다시 확인하세요.', 'STALE_PREVIEW');
    if (!result.editableTimeSettings?.some(item => item.path === 'Execution.Duration')) {
      // Unity answered without the feature: the screen asks for the update, not just a refresh.
      this.state.capabilities = { attackTiming: false }; this.invalidatePreview(); this.changed(false);
      throw fault(`설치된 Unity 연동이 공격 종료 저장을 지원하지 않아요: ${UPDATE_STEPS}`, 'INTEGRATION_UPDATE_REQUIRED');
    }
    this.preview = result.canApply ? { changeId: result.changeId, jobId: job.id, context, revision } : null;
    if (earlier) this.setNotice(`같은 원본의 사본에 이어서 저장합니다: ${earlier.path}. 원본은 바꾸지 않습니다.`, 'next');
    return earlier ? { ...result, continuesCopy: earlier.path } : result;
  }
  /** The copy already saved from this job's original, when it holds the same attack slot. */
  earlierCopy(job) {
    if (!job.copy || job.mode !== 'update' || !job.sourceGuid) return null;
    for (const other of this.state.jobs) {
      if (other === job || !other.copy || other.mode !== 'update' || other.sourceGuid !== job.sourceGuid || other.status !== 'saved') continue;
      const asset = (other.savedAssets || []).find(item => item?.guid);
      const target = asset && this.state.targets.find(item => item.sourceGuid === asset.guid && item.actionPath === job.actionPath);
      if (target?.snapshot) return { target, path: asset.path || asset.guid };
    }
    return null;
  }
  async applyChange(changeId) {
    this.idle(); this.connected();
    if (!this.preview || this.preview.changeId !== changeId || this.preview.jobId !== this.state.selectedJobId || this.preview.revision !== this.previewRevision || this.preview.context !== this.contextKey() || !this.job().reviewed) throw fault('변경 내용을 다시 확인하세요.');
    const job = this.job(); this.saveResolved(job);
    const requestId = randomUUID();
    // Persist the request identity before dispatch, including a crash during registration or copy saving.
    job.pendingSave = { changeId, requestId };
    this.changed();
    this.applying = true; this.state.busy = true; this.changed(false);
    try {
      const result = await this.client.command('apply', { changeId, adapterId: 'four-tiger-sword' }, { timeoutMs: 120000, id: requestId });
      this.saved(job, result);
      // The change Unity reports next is the one just saved here, not somebody else's edit.
      if (!job.copy) this.setTarget(job, undefined);
      this.preview = null; this.changed(); await this.refreshCatalog();
      if (!job.copy) {
        if (result.actionPath) { job.actionPath = result.actionPath; job.mode = 'update'; }
        this.setTarget(job, this.state.targets.find(target => target.sourceGuid === job.sourceGuid && target.actionPath === job.actionPath));
      }
      return result;
    } catch (error) {
      let receipt;
      try { receipt = this.client.response(requestId); } catch { /* Keep uncertain requests for recovery. */ }
      if (receipt?.complete && !receipt.error) this.saved(job, receipt.result);
      else if (error.code === 'TIMEOUT') { job.pendingSave = null; job.error = error.message; }
      else { job.error = error.message; job.progressText = 'Unity 저장 결과 확인 대기'; }
      throw error;
    } finally { this.preview = null; this.applying = false; this.state.busy = false; this.changed(); }
  }
  async shutdown() {
    this.abortController?.abort(); this.cancelAnimationSearch();
    await Promise.allSettled([this.queuePromise, this.searchPromise].filter(Boolean));
  }
}
module.exports = { Controller };
