const test = require('node:test');
const assert = require('node:assert/strict');
const { Controller } = require('../src/controller.cjs');
const clip = { guid: 'a'.repeat(32), localId: '7400000', name: 'Attack', length: 1, sourceFingerprint: 'hash' };
function fixture({ failAI = false, uncertainSave = false, deferPreview = false } = {}) {
  const calls = []; let batch = 0, snapshot = 'snapshot', details = {}, actors = [{ id: 'actor', label: 'Player' }];
  let persisted, requestId, releasePreview, receipt = { complete: false }, journal = { status: 'preview' };
  const client = { projectPath: 'C:/test', heartbeat: () => ({ ready: true }), mediaPath: filename => filename,
    response: () => receipt,
    command: async (command, payload, options) => {
      calls.push({ command, payload });
      if (command === 'actors') return { actors };
      if (command === 'targets') return { capabilities: { attackTiming: true }, sources: [{ guid: 's', label: 'Fire' }], targets: [0, 1].map(index => ({ sourceGuid: 's', actionPath: `Actions.ComboSteps.Array.data[${index}]`, label: `Fire / ${index + 1}`, duration: 1, ...details[index], snapshot: `${snapshot}${payload.actorId === 'actor' ? '' : '-' + payload.actorId}` })), groups: [] };
      if (command === 'saveStatus') return journal;
      if (command === 'capture') { batch++; return { sessionId: 'session', clip, duration: 1, fps: payload.fps, frames: (payload.times || Array.from({ length: 25 }, (_, i) => i / 24)).map((time, i) => ({ id: `b${batch}f${i}`, time, path: '/frame.png' })) }; }
      if (command === 'previewChange') {
        if (deferPreview) await new Promise(resolve => { releasePreview = resolve; });
        return { changeId: 'change', canApply: true, issues: [], editableTimeSettings: [{ path: 'Execution.Duration', value: 1 }] };
      }
      if (command === 'apply') {
        requestId = options.id;
        assert.equal(persisted.jobs[0].pendingSave.requestId, requestId, 'persist request ID before Unity dispatch');
        if (uncertainSave) throw Object.assign(new Error('uncertain'), { code: 'TIMEOUT_UNCERTAIN', requestId });
        return { assets: [{ path: 'Assets/result.asset' }], summary: '완료' };
      }
      return {};
    } };
  const store = { load: () => ({ jobs: [], settings: {} }), save(project, value) { persisted = structuredClone(value); }, savePreferences() {} };
  const ai = { status: async () => ({ available: true, authenticated: true }), analyze: async () => {
    if (failAI) throw Object.assign(new Error('limit'), { code: 'AI_USAGE_LIMIT' });
    return { status: 'hits', summary: '베기', windows: [{ start: .25, end: .5, reason: '앞으로 베기', uncertain: false }] };
  } };
  return { controller: new Controller({ store, clientFactory: () => client, ai }), calls, releasePreview: () => releasePreview(),
    changeSnapshot(value, changes = {}) { snapshot = value; Object.assign(details, changes); },
    addActor(id) { actors = [...actors, { id, label: id }]; },
    completeSave(value) { receipt = { complete: true, result: value }; },
    recoveryState(nextReceipt, nextJournal) { receipt = nextReceipt; journal = nextJournal; } };
}
test('queue captures, coarsely analyzes, refines and leaves a review draft without applying', async () => {
  const { controller: c, calls } = fixture(); await c.connectProject('C:/test'); c.addJobs([clip, clip]);
  c.analyzeJobs(c.state.jobs.map(job => job.id)); await c.queuePromise;
  assert.ok(c.state.jobs.every(job => job.status === 'review' && job.windows.length === 1 && !job.reviewed));
  assert.equal(calls.filter(call => call.command === 'capture').length, 4);
  assert.equal(calls.filter(call => call.command === 'apply').length, 0);
  assert.equal(c.state.busy, false);
});
test('AI limit preserves captured frames and does not start the next queued job', async () => {
  const { controller: c } = fixture({ failAI: true }); await c.connectProject('C:/test'); c.addJobs([clip, clip]);
  c.analyzeJobs(c.state.jobs.map(job => job.id)); await c.queuePromise;
  assert.equal(c.state.jobs[0].status, 'failed'); assert.ok(c.state.jobs[0].frames.length);
  assert.equal(c.state.jobs[1].status, 'draft');
});
test('editing a reviewed preview invalidates apply; saved changes require explicit preview and apply', async () => {
  const { controller: c, calls } = fixture(); await c.connectProject('C:/test'); c.addJobs([clip]); const job = c.job();
  c.analyzeJobs([job.id]); await c.queuePromise;
  c.updateJob(job.id, { sourceGuid: 's', actionPath: 'Actions.ComboSteps.Array.data[0]' });
  await assert.rejects(c.previewChange(), /검토/);
  c.updateJob(job.id, { reviewed: true }); await c.previewChange();
  c.updateJob(job.id, { windows: [{ start: .3, end: .6, sourceIndex: -1 }] });
  await assert.rejects(c.applyChange('change'), /다시 확인/);
  c.updateJob(job.id, { reviewed: true }); await c.previewChange(); await c.applyChange('change');
  assert.equal(job.status, 'saved'); assert.equal(calls.filter(call => call.command === 'apply').length, 1);
  assert.ok(!('frames' in calls.find(call => call.command === 'previewChange').payload));
});
async function reviewedPair(options) {
  const f = fixture(options); const c = f.controller; f.addActor('other'); await c.connectProject('C:/test'); await c.updateSettings({ actorId: 'actor' });
  c.addJobs([clip, clip]); c.analyzeJobs(c.state.jobs.map(job => job.id)); await c.queuePromise;
  c.state.jobs.forEach((job, index) => { c.updateJob(job.id, { sourceGuid: 's', actionPath: `Actions.ComboSteps.Array.data[${index}]` }); c.updateJob(job.id, { reviewed: true }); });
  return { ...f, c, jobs: c.state.jobs };
}
test('a second attack saved as a copy goes into the copy already made from the same original', async () => {
  const { c, jobs, calls } = await reviewedPair();
  // The first attack was saved as a copy; Unity now lists that copy as its own source.
  Object.assign(jobs[0], { copy: true, status: 'saved', savedAssets: [{ guid: 'copy-guid', path: 'Assets/Results/Fire_HitTiming.asset' }] });
  c.state.targets.push({ sourceGuid: 'copy-guid', actionPath: 'Actions.ComboSteps.Array.data[1]', label: 'Fire_HitTiming / 2', duration: 1, snapshot: 'copy-snapshot' });
  c.updateJob(jobs[1].id, { copy: true }); c.updateJob(jobs[1].id, { reviewed: true }); c.state.selectedJobId = jobs[1].id;
  const result = await c.previewChange();
  const sent = calls.filter(call => call.command === 'previewChange').at(-1).payload;
  assert.deepEqual([sent.sourceGuid, sent.copy, sent.expectedSnapshot], ['copy-guid', false, 'copy-snapshot']);
  assert.equal(result.continuesCopy, 'Assets/Results/Fire_HitTiming.asset');
  assert.match(c.state.notice, /사본에 이어서 저장합니다.*원본은 바꾸지 않습니다/);
  assert.equal(jobs[1].sourceGuid, 's', 'the job keeps naming its original');
  // Without an earlier copy of that slot, a new copy is made as before.
  c.state.targets = c.state.targets.filter(item => item.sourceGuid !== 'copy-guid');
  await c.previewChange();
  assert.equal(calls.filter(call => call.command === 'previewChange').at(-1).payload.copy, true);
});
test('choosing another character or weapon keeps every review but never lets that work be saved', async () => {
  const { c, jobs, calls } = await reviewedPair(); const kept = structuredClone(jobs);
  for (const patch of [{ weaponId: 'sword' }, { weaponId: '', weaponBone: 'hand' }, { weaponBone: '', actorId: 'other' }]) {
    await c.updateSettings(patch);
    assert(jobs.every(job => job.reviewed), JSON.stringify(patch)); assert.equal(c.state.notice, '');
    await assert.rejects(c.previewChange(), /다시 촬영/);
  }
  assert.equal(calls.filter(call => call.command === 'previewChange').length, 0);
  await c.updateSettings({ actorId: 'actor' });
  assert.deepEqual(jobs.map(job => [job.reviewed, job.expectedSnapshot]), kept.map(job => [true, job.expectedSnapshot]));
  await c.previewChange(); assert.equal(calls.filter(call => call.command === 'previewChange').length, 1);
});
test('changes made in Unity while another character was chosen are still noticed on return', async () => {
  const { c, jobs, changeSnapshot } = await reviewedPair();
  await c.updateSettings({ actorId: 'other' }); changeSnapshot('edited', { 1: { duration: .7 } }); await c.refreshCatalog();
  assert(jobs.every(job => job.reviewed), 'nothing is decided for work that cannot be saved now');
  await c.updateSettings({ actorId: 'actor' });
  assert.deepEqual(jobs.map(job => job.reviewed), [true, false]); assert.match(c.state.notice, /다시 확인/);
});
test('saving one attack keeps the reviews of other attacks in the same asset', async () => {
  const { c, jobs, changeSnapshot, calls } = await reviewedPair(); c.state.selectedJobId = jobs[0].id;
  c.updateJob(jobs[0].id, { copy: false }); c.updateJob(jobs[0].id, { reviewed: true });
  await c.previewChange(); changeSnapshot('after-save', { 0: { duration: .9 } }); await c.applyChange('change');
  assert.equal(jobs[0].status, 'saved'); assert.equal(jobs[1].reviewed, true); assert.equal(c.state.notice, '', 'our own save is not reported as a change made elsewhere');
  assert.deepEqual(jobs.map(job => job.expectedSnapshot), ['after-save', 'after-save']);
  c.state.selectedJobId = jobs[1].id; await c.previewChange();
  assert.equal(calls.filter(call => call.command === 'previewChange').at(-1).payload.expectedSnapshot, 'after-save');
  assert.ok(!('expectedTarget' in calls.filter(call => call.command === 'previewChange').at(-1).payload));
});
test('drafts saved before this rule existed ask for one more review when Unity data changed', async () => {
  const { c, jobs, changeSnapshot } = await reviewedPair(); delete jobs[0].expectedTarget;
  changeSnapshot('later'); await c.refreshCatalog();
  assert.deepEqual(jobs.map(job => job.reviewed), [false, true]);
});
test('analysing again with the new character follows its attack data', async () => {
  const { c, jobs } = await reviewedPair(); await c.updateSettings({ actorId: 'other' });
  c.analyzeJobs([jobs[0].id]); await c.queuePromise;
  assert.equal(jobs[0].expectedSnapshot, 'snapshot-other'); assert.equal(jobs[0].reviewed, false); assert.equal(jobs[1].reviewed, true);
  c.state.selectedJobId = jobs[0].id; c.updateJob(jobs[0].id, { reviewed: true }); await c.previewChange();
});
test('time values applied before choosing the attack survive choosing it, and only a later switch clears them', async () => {
  const { c } = await reviewedPair();
  const job = c.state.jobs[0];
  c.updateJob(job.id, { sourceGuid: '', actionPath: '' });
  c.updateJob(job.id, { timeOverrides: [{ path: 'Execution.Duration', value: .9 }, { path: 'Execution.ComboTransitionTime', value: .6 }] });
  c.updateJob(job.id, { sourceGuid: 's', actionPath: 'Actions.ComboSteps.Array.data[0]' });
  assert.deepEqual(job.timeOverrides.map(item => item.path), ['Execution.Duration', 'Execution.ComboTransitionTime'], 'the first choice keeps what was applied');
  assert.equal(c.state.notice, '');
  c.updateJob(job.id, { actionPath: 'Actions.ComboSteps.Array.data[1]' });
  assert.deepEqual(job.timeOverrides, []);
  assert.match(c.state.notice, /다른 공격으로 바꿔서.*비웠습니다/);
});
test('changing preview actor prevents saving analysis from the prior character', async () => {
  const { controller: c } = fixture(); await c.connectProject('C:/test'); c.addJobs([clip]);
  c.analyzeJobs([c.job().id]); await c.queuePromise; c.state.settings.weaponId = 'different'; c.updateJob(c.job().id, { reviewed: true });
  await assert.rejects(c.previewChange(), /다시 촬영/);
});

test('refreshing changed Unity targets rebases drafts and requires review without losing edits or touching pending saves', async () => {
  const { controller: c, calls, changeSnapshot } = fixture(); await c.connectProject('C:/test'); c.addJobs([clip]); const job = c.job();
  c.analyzeJobs([job.id]); await c.queuePromise;
  c.updateJob(job.id, { sourceGuid: 's', actionPath: 'Actions.ComboSteps.Array.data[0]', timeOverrides: [{ path: 'Execution.ComboTransitionTime', value: .8 }] });
  c.updateJob(job.id, { reviewed: true }); await c.previewChange();
  const windows = structuredClone(job.windows), times = structuredClone(job.timeOverrides);
  changeSnapshot('updated-snapshot', { 0: { duration: 1.2 } }); await c.refreshCatalog();
  assert.equal(job.expectedSnapshot, 'updated-snapshot'); assert.equal(job.reviewed, false);
  assert.deepEqual(job.windows, windows); assert.deepEqual(job.timeOverrides, times);
  await assert.rejects(c.applyChange('change'), /다시 확인/);
  c.updateJob(job.id, { reviewed: true }); await c.previewChange();
  assert.equal(calls.filter(call => call.command === 'previewChange').at(-1).payload.expectedSnapshot, 'updated-snapshot');
  assert.equal(calls.filter(call => call.command === 'apply').length, 0);
  job.pendingSave = { changeId: 'change', requestId: 'request' };
  changeSnapshot('pending-snapshot'); await c.refreshCatalog();
  assert.equal(job.expectedSnapshot, 'updated-snapshot'); assert.ok(job.pendingSave);
});

test('uncertain saves preserve request identity, block draft mutation and recover without a second apply', async () => {
  const { controller: c, calls, completeSave } = fixture({ uncertainSave: true });
  await c.connectProject('C:/test'); c.addJobs([clip]); const job = c.job();
  c.analyzeJobs([job.id]); await c.queuePromise;
  c.updateJob(job.id, { sourceGuid: 's', mode: 'register', copy: false });
  c.updateJob(job.id, { reviewed: true }); await c.previewChange();
  await assert.rejects(c.applyChange('change'), { code: 'TIMEOUT_UNCERTAIN' });
  assert.ok(job.pendingSave.requestId);
  assert.throws(() => c.removeJob(job.id), { code: 'SAVE_PENDING' });
  assert.throws(() => c.analyzeJobs([job.id]), { code: 'SAVE_PENDING' });
  assert.throws(() => c.updateJob(job.id, { reviewed: false }), { code: 'SAVE_PENDING' });
  completeSave({ actionPath: 'Actions.ComboSteps.Array.data[0]', assets: [{ path: 'Assets/result.asset' }] });
  c.poll(); await c.recoveryPromise;
  assert.equal(job.pendingSave, null); assert.equal(job.status, 'saved'); assert.equal(job.mode, 'update');
  assert.equal(job.actionPath, 'Actions.ComboSteps.Array.data[0]'); assert.equal(job.expectedSnapshot, 'snapshot');
  assert.equal(calls.filter(call => call.command === 'apply').length, 1);
});

test('a late preview response cannot authorize saving edits made during the request', async () => {
  const { controller: c, releasePreview } = fixture({ deferPreview: true });
  await c.connectProject('C:/test'); c.addJobs([clip]); const job = c.job();
  c.analyzeJobs([job.id]); await c.queuePromise; c.updateJob(job.id, { reviewed: true });
  const pending = c.previewChange();
  c.updateJob(job.id, { windows: [{ start: .4, end: .6 }] }); c.updateJob(job.id, { reviewed: true });
  releasePreview(); await assert.rejects(pending, { code: 'STALE_PREVIEW' });
  assert.equal(c.preview, null); await assert.rejects(c.applyChange('change'), /다시 확인/);
});

test('adapter journal recovers a committed save even when bridge recovery reports interruption', async () => {
  const { controller: c, calls, recoveryState } = fixture();
  await c.connectProject('C:/test'); c.addJobs([clip]); const job = c.job();
  Object.assign(job, { copy: false, mode: 'register', sourceGuid: 's', pendingSave: { requestId: 'request', changeId: 'change' } });
  recoveryState({ complete: true, error: 'interrupted', code: 'INTERRUPTED' },
    { status: 'complete', result: { actionPath: 'Actions.ComboSteps.Array.data[0]', assets: [{ path: 'Assets/result.asset' }] } });
  c.poll(); await c.recoveryPromise;
  assert.equal(job.status, 'saved'); assert.equal(job.mode, 'update'); assert.equal(job.pendingSave, null);
  assert.equal(calls.filter(call => call.command === 'apply').length, 0);
});

test('pre-dispatch crash unlocks only with proof of no mutation; unfinished mutation stays locked', async () => {
  const { controller: c, recoveryState } = fixture(); await c.connectProject('C:/test'); c.addJobs([clip]); const job = c.job();
  job.pendingSave = { requestId: 'request', changeId: 'change' };
  recoveryState({ complete: false }, { status: 'preview' });
  c.poll(); await c.recoveryPromise; assert.equal(job.pendingSave, null);
  job.pendingSave = { requestId: 'request', changeId: 'change' };
  recoveryState({ complete: true, error: 'interrupted' }, { status: 'recovery-required' });
  c.poll(); await c.recoveryPromise; assert.ok(job.pendingSave); assert.match(job.error, /Recover Interrupted Save/);
  recoveryState({ complete: true, error: 'interrupted' }, { status: 'rolled-back' });
  c.poll(); await c.recoveryPromise; assert.equal(job.pendingSave, null); assert.notEqual(job.status, 'saved');
});
