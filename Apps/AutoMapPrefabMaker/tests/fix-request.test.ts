import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_DESIGNER, parseGenerationSettings } from '../src/shared/features';
import { DEFAULT_SETTINGS, parseProjectFile } from '../src/shared/map';
import { legacyConcept } from '../src/shared/concepts';
import { FIX_REQUEST_TAG, REQUEST_PROMPT_LIMIT, fixRequestSettings, stripFixRequest, withFixRequest } from '../src/shared/fix-request';
import { canFixVariant, fixVariant, generateVariants, type MapVariant } from '../src/shared/variants';
import type { GenerationSettings, GridMap, ProjectFile } from '../src/shared/types';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
const BRIEF = '넓은 전투방을 만들어 주세요.';

function room(index = -1, prop = false): GridMap {
  const rows = ['#D######', '#......#', '#......#', '#......#', '#......#', '#......#', '#......#', '########'];
  if (index >= 0) { const x = 2 + index % 4, row = 2 + Math.floor(index / 4); rows[row] = rows[row].slice(0, x) + '#' + rows[row].slice(x + 1); }
  if (prop) rows[5] = '#..P...#';
  return { version: 4, name: '전투방', width: 8, height: 8, cellSize: 2, maxStepHeight: .4, rows,
    elevations: Array.from({ length: 8 }, () => Array(8).fill(0)), ramps: [],
    connections: [{ id: 'north', label: 'North', x: 1, row: 0, direction: 0, width: 2, height: 3, kind: 'door' }], assetOverrides: [] };
}
/** Props are switched off, so a blocking prop in the AI result misses a generation check. */
function source(method: 'image' | 'direct' = 'image'): ProjectFile {
  return parseProjectFile({ formatVersion: 1, map: room(), settings: { ...DEFAULT_SETTINGS, connectionWidth: 2, conceptMode: 'manual', prompt: BRIEF, width: 8, height: 8, connectionCount: 1, generationMethod: method, designer: { ...DEFAULT_DESIGNER, elevation: false, props: false } },
    bindings: [{ id: 'floor', role: 'floor', label: '바닥', prefabGuid: '1'.repeat(32), prefabPath: 'Assets/Floor.prefab', scale: { x: 2, y: 1, z: 2 }, offset: { x: 0, y: 0, z: 0 }, rotationY: 0 }] });
}
async function batchWithIssues(method: 'image' | 'direct' = 'image'): Promise<MapVariant[]> {
  let index = -1;
  return generateVariants(source(method), 2, {
    isCancelled: () => false,
    generateImage: async () => { index++; return PNG; },
    extractLayout: async () => room(index, index === 0),
    generateLayout: async () => { index++; return room(index, index === 0); },
  });
}

test('fix request appends concrete failed checks once and keeps the brief', () => {
  const text = withFixRequest(BRIEF, ['연결문 수가 요청한 2개와 다른 1개입니다.', '  장애물   끄기 조건 위반  ', '연결문 수가 요청한 2개와 다른 1개입니다.', '']);
  assert.ok(text.startsWith(BRIEF));
  assert.equal(text.split(FIX_REQUEST_TAG).length, 2);
  assert.match(text, /The previous result failed these checks; return a corrected map that fixes them while keeping the rest/);
  assert.match(text, /\n- 연결문 수가 요청한 2개와 다른 1개입니다\.\n- 장애물 끄기 조건 위반$/);
  // A second request replaces the earlier list instead of stacking another one.
  const again = withFixRequest(text, ['새 문제']);
  assert.equal(again.split(FIX_REQUEST_TAG).length, 2); assert.match(again, /- 새 문제$/); assert.doesNotMatch(again, /장애물/);
  assert.equal(stripFixRequest(again), BRIEF);
  assert.deepEqual(legacyConcept({ ...DEFAULT_SETTINGS, prompt: again }), { source: 'manual', text: BRIEF });
  assert.throws(() => withFixRequest(BRIEF, [' ', '']), /검사 결과가 없습니다/);
});

test('fix request trims the issue list to the request prompt limit and rejects a brief with no room', () => {
  const brief = '가'.repeat(5200), issues = Array.from({ length: 40 }, (_, i) => `문제 ${i + 1}: ${'세부 설명 '.repeat(8)}`);
  const text = withFixRequest(brief, issues);
  assert.ok(text.length <= REQUEST_PROMPT_LIMIT);
  assert.match(text, /- 문제 1: /); assert.doesNotMatch(text, /- 문제 40: /); assert.match(text, /\(\+\d+ more failed checks\)$/);
  const long = withFixRequest(BRIEF, ['x'.repeat(5000)]);
  assert.ok(long.length < 1000, 'a single issue is shortened');
  assert.throws(() => withFixRequest('가'.repeat(5990), ['문제']), /맵 설명이 길어서/);
  // The settings parser accepts the request it produces.
  const settings = fixRequestSettings({ ...DEFAULT_SETTINGS, prompt: brief }, issues);
  assert.equal(parseGenerationSettings(settings).prompt, settings.prompt);
});

test('candidates with missed checks keep their exact request so they can be fixed', async () => {
  const result = await batchWithIssues();
  assert.ok(result[0].issues?.length); assert.equal(canFixVariant(result[0]), true);
  assert.equal(result[0].request!.settings.prompt, BRIEF); assert.deepEqual(result[0].request!.context, { candidateIndex: 0, candidateCount: 2, previousStructures: [] });
  assert.equal(result[1].issues, undefined); assert.equal(result[1].request, undefined); assert.equal(canFixVariant(result[1]), false);
});

test('fixing an image candidate re-runs image then extraction with the fix request and replaces the candidate', async () => {
  const batch = await batchWithIssues(), target = batch[0], before = structuredClone(batch);
  const calls: string[] = [], prompts: GenerationSettings[] = [];
  const fixed = await fixVariant(target, batch, {
    isCancelled: () => false,
    generateImage: async (settings, catalog, context) => { calls.push('image'); prompts.push(settings); assert.deepEqual(catalog, target.project!.bindings); assert.deepEqual(context, target.request!.context); return PNG; },
    extractLayout: async (settings, image) => { calls.push('extract'); assert.equal(image, PNG); assert.deepEqual(settings, prompts[0]); return room(5); },
    generateLayout: async () => { throw new Error('direct layout must not run for an image candidate'); },
  });
  assert.deepEqual(calls, ['image', 'extract']);
  assert.ok(prompts[0].prompt.startsWith(BRIEF)); assert.ok(prompts[0].prompt.includes(FIX_REQUEST_TAG));
  for (const issue of target.issues!) assert.ok(prompts[0].prompt.includes(issue));
  assert.equal(prompts[0].width, target.request!.settings.width); assert.equal(prompts[0].seed, target.request!.settings.seed);
  assert.equal(fixed!.id, target.id); assert.equal(fixed!.index, target.index); assert.equal(fixed!.label, target.label);
  assert.equal(fixed!.status, 'ready'); assert.equal(fixed!.issues, undefined); assert.equal(fixed!.request, undefined);
  assert.equal(fixed!.project!.map.name, '1번 후보 - 전투방'); assert.equal(fixed!.project!.blueprintDataUrl, PNG);
  assert.deepEqual(fixed!.project!.settings, target.project!.settings); assert.deepEqual(fixed!.concept, target.concept);
  assert.deepEqual(batch, before, 'inputs are not changed');
});

test('fixing a direct candidate uses direct layout only and keeps a fixable request when checks still fail', async () => {
  const batch = await batchWithIssues('direct'), target = batch[0];
  const calls: string[] = [];
  const fixed = await fixVariant(target, batch, {
    isCancelled: () => false,
    generateImage: async () => { throw new Error('image generation must not run'); },
    extractLayout: async () => { throw new Error('extraction must not run'); },
    generateLayout: async settings => { calls.push(settings.prompt); return room(6, true); },
  });
  assert.equal(calls.length, 1); assert.ok(calls[0].includes(FIX_REQUEST_TAG));
  assert.ok(fixed!.issues?.length); assert.equal(fixed!.project!.blueprintDataUrl, undefined);
  // The stored request is the original one, so a second fix does not stack fix requests.
  assert.equal(fixed!.request!.settings.prompt, BRIEF); assert.equal(canFixVariant(fixed!), true);
});

test('fixing stops on cancellation, rejects duplicates of other candidates and only accepts candidates with issues', async () => {
  const batch = await batchWithIssues(), target = batch[0];
  let cancelled = false;
  const late = await fixVariant(target, batch, { isCancelled: () => cancelled, generateImage: async () => { cancelled = true; return PNG; }, extractLayout: async () => { throw new Error('extraction must not start after cancellation'); } });
  assert.equal(late, undefined);
  await assert.rejects(fixVariant(target, batch, { isCancelled: () => false, generateImage: async () => PNG, extractLayout: async () => room(1) }), /다른 후보와 지형이 같습니다/);
  await assert.rejects(fixVariant(target, batch, { isCancelled: () => false, generateImage: async () => PNG, extractLayout: async () => { throw new Error('SMOKE failure'); } }), /SMOKE failure/);
  await assert.rejects(fixVariant(batch[1], batch, { isCancelled: () => false, generateImage: async () => PNG, extractLayout: async () => room(5) }), /검사 결과가 있는 완성 후보/);
});
