'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Controller } = require('../src/controller.cjs');

const clip = { guid: 'a'.repeat(32), localId: '74', name: 'Attack', length: 1, sourceFingerprint: 'hash' };
async function fixture() {
  const control = { fail: null, hang: false, windows: [{ start: .25, end: .5, uncertain: false }] };
  let saved, batch = 0;
  const client = { projectPath: 'C:/preserve-test', heartbeat: () => ({ ready: true }), mediaPath: value => value,
    command: async (command, payload) => {
      if (command === 'actors') return { actors: [{ id: 'actor' }] };
      if (command === 'targets') return { capabilities: { attackTiming: true }, targets: [] };
      if (command === 'capture') { batch++; return { sessionId: 's' + batch, clip, duration: 1, frames: payload.times.map(time => ({ id: `b${batch}t${time}`, time, path: '/frame.png' })) }; }
      return {};
    } };
  const ai = { status: async () => ({ available: true, authenticated: true }),
    analyze: async () => {
      if (control.onAnalyze) control.onAnalyze();
      if (control.fail) throw Object.assign(new Error('analysis failed'), { code: control.fail });
      return { status: control.windows.length ? 'hits' : 'no-hit', summary: '타격', windows: structuredClone(control.windows) };
    },
    analyzeTiming: async () => { throw Object.assign(new Error('timing unavailable'), { code: 'AI_INVALID_OUTPUT' }); } };
  const c = new Controller({ store: { load: () => ({ jobs: [], settings: {} }), save(_project, value) { saved = structuredClone(value); }, savePreferences() {} }, clientFactory: () => client, ai });
  await c.connectProject('C:/preserve-test'); c.addJobs([clip]);
  const analyze = async () => { c.analyzeJobs([c.job().id]); await c.queuePromise; };
  await analyze();
  c.updateJob(c.job().id, { windows: [{ start: .3, end: .6, sourceIndex: -1 }], timeOverrides: [{ path: 'Execution.Duration', value: .8 }] });
  c.updateJob(c.job().id, { reviewed: true });
  return { c, control, analyze, saved: () => saved };
}
const state = job => structuredClone({ windows: job.windows, frames: job.frames, contextKey: job.contextKey, sessionId: job.sessionId, timeOverrides: job.timeOverrides, analysisStatus: job.analysisStatus });

test('a failed re-analysis leaves the hand-edited windows exactly as they were', async () => {
  for (const code of ['AI_INVALID_OUTPUT', 'AI_USAGE_LIMIT', 'TIMEOUT_UNCERTAIN']) {
    const { c, control, analyze } = await fixture(); const before = state(c.job());
    control.fail = code; await analyze();
    assert.equal(c.job().status, 'failed'); assert.equal(c.job().error, 'analysis failed');
    assert.deepEqual(state(c.job()), before);
    assert.equal(c.job().reviewed, false); assert.equal(c.job().versions.length, 0);
  }
});
test('cancelling a re-analysis keeps the edits, and a crash during it never persisted empty windows', async () => {
  const { c, control, analyze, saved } = await fixture(); const before = state(c.job()); let during;
  control.onAnalyze = () => { during = saved().jobs[0].windows; c.abortController.abort(); };
  control.fail = 'CANCELLED'; await analyze();
  assert.equal(c.job().status, 'cancelled'); assert.deepEqual(state(c.job()), before);
  assert.deepEqual(during, before.windows);
});
test('a completed re-analysis archives the edits, and restoring can be undone', async () => {
  const { c, control, analyze } = await fixture(); const before = state(c.job());
  control.windows = []; await analyze();
  const job = c.job();
  assert.equal(job.status, 'review'); assert.deepEqual(job.windows, []); assert.equal(job.versions.length, 1);
  c.restoreVersion(job.id, job.versions[0].savedUtc);
  assert.deepEqual(job.windows, before.windows); assert.deepEqual(job.frames, before.frames);
  assert.deepEqual(job.timeOverrides, before.timeOverrides); assert.equal(job.reviewed, false); assert.equal(job.versions.length, 1);
  c.restoreVersion(job.id, job.versions[0].savedUtc);
  assert.deepEqual(job.windows, []);
  assert.throws(() => c.restoreVersion(job.id, 'missing'), /이전 결과/);
});
test('restoring is refused while a Unity save is unresolved', async () => {
  const { c, analyze } = await fixture(); await analyze(); const job = c.job();
  job.pendingSave = { requestId: 'r', changeId: 'c' };
  assert.throws(() => c.restoreVersion(job.id, job.versions[0].savedUtc), { code: 'SAVE_PENDING' });
});
