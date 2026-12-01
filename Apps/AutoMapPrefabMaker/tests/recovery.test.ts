import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { MAX_RECOVERIES, RecoveryStore } from '../electron/services/recovery';
import { createDemoMap, DEFAULT_SETTINGS } from '../src/shared/map';
import type { ProjectFile } from '../src/shared/types';

function project(name: string): ProjectFile {
  const map = createDemoMap();
  map.name = name;
  return { formatVersion: 1, map, settings: structuredClone(DEFAULT_SETTINGS), bindings: [] };
}
async function store(t: any) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'map-recovery-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = path.join(root, 'recovery');
  return { directory, recovery: new RecoveryStore(directory), age: (id: string, seconds: number) => utimes(path.join(directory, id === 'latest' ? 'latest.baekho.json' : `map-${id}.baekho.json`), Date.now() / 1000 - seconds, Date.now() / 1000 - seconds) };
}

test('editing another map keeps the copy of the first one', async t => {
  const { recovery, age } = await store(t);
  assert.deepEqual(await recovery.list(), []); assert.equal(await recovery.load(), null); assert.equal(await recovery.load('map-a'), null);
  await recovery.save(project('맵 A'), 'a'); await age('a', 60);
  await recovery.save(project('맵 B'), 'b');
  await recovery.save(project('맵 B 수정'), 'b');
  assert.deepEqual((await recovery.list()).map(entry => [entry.id, entry.name]), [['b', '맵 B 수정'], ['a', '맵 A']]);
  assert.equal((await recovery.load('a'))?.map.name, '맵 A'); assert.equal((await recovery.load())?.map.name, '맵 B 수정');
  const entry = (await recovery.list())[0], demo = createDemoMap();
  assert.deepEqual([entry.width, entry.height], [demo.width, demo.height]); assert(entry.savedAt > Date.now() - 60_000);
});

test('the single copy of earlier versions stays listed and readable', async t => {
  const { recovery, directory, age } = await store(t);
  await recovery.save(project('예전 사본')); await age('latest', 30);
  assert.deepEqual(await readdir(directory), ['latest.baekho.json']);
  await recovery.save(project('새 맵'), 'new');
  assert.deepEqual((await recovery.list()).map(item => [item.id, item.name]), [['new', '새 맵'], ['latest', '예전 사본']]);
  assert.equal((await recovery.load('latest'))?.map.name, '예전 사본');
  await recovery.remove('latest'); assert.deepEqual((await recovery.list()).map(item => item.id), ['new']);
});

test('only the oldest copies are given up and never the one just written', async t => {
  const { recovery, directory, age } = await store(t);
  for (let i = 0; i < MAX_RECOVERIES; i++) { await recovery.save(project(`맵 ${i}`), `m${i}`); await age(`m${i}`, 1000 - i); }
  await recovery.save(project('하나 더'), 'extra');
  const ids = (await recovery.list()).map(item => item.id);
  assert.equal(ids.length, MAX_RECOVERIES); assert(ids.includes('extra') && !ids.includes('m0') && ids.includes('m1'));
  assert.equal((await readdir(directory)).some(name => name.includes('m0.')), false, 'its note leaves with it');
  await age('extra', 5000); await recovery.save(project('다시'), 'extra');
  assert((await recovery.list()).some(item => item.id === 'extra'));
});

test('a damaged copy does not hide the others', async t => {
  const { recovery, directory, age } = await store(t);
  await recovery.save(project('멀쩡한 맵'), 'good'); await age('good', 100);
  await writeFile(path.join(directory, 'map-bad.baekho.json'), '{');
  await writeFile(path.join(directory, 'notes.txt'), 'x'); await mkdir(path.join(directory, 'map-folder.baekho.json'));
  const entries = await recovery.list();
  assert.deepEqual(entries.map(item => [item.id, item.unreadable === true]), [['bad', true], ['good', false]]);
  assert.equal((await recovery.load())?.map.name, '멀쩡한 맵'); await assert.rejects(recovery.load('bad'));
  await recovery.remove('bad'); assert.deepEqual((await recovery.list()).map(item => item.id), ['good']);
});

test('a save in flight cannot bring back a removed copy, and only plain names are accepted', async t => {
  const { recovery } = await store(t);
  const saving = recovery.save(project('저장 중'), 'a'), removing = recovery.remove('a');
  await Promise.all([saving, removing]); assert.deepEqual(await recovery.list(), []);
  await recovery.remove('a');
  for (const id of ['../x', 'a/b', '', 'a.b', 'x'.repeat(65), 3, {}]) {
    assert.throws(() => recovery.save(project('x'), id as any), /복구 사본/); assert.throws(() => recovery.remove(id), /복구 사본/);
  }
  await assert.rejects(recovery.load('../x'), /복구 사본/);
  assert.throws(() => recovery.save({ formatVersion: 1 }, 'bad-project')); assert.deepEqual(await recovery.list(), []);
});
