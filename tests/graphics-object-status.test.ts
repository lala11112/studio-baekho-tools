import test from 'node:test';
import assert from 'node:assert/strict';
import { graphicsObjectBadge, nextProjectName, styleGuideSummary } from '../src/graphics/object-status';
import type { GraphicsTask } from '../shared/graphics';

const task = (id: string, status: GraphicsTask['status'], createdAt: string, extra: Partial<GraphicsTask> = {}): GraphicsTask => ({ id, objectId: 'o', taskId: 'I01', createdAt, updatedAt: createdAt, status, inputVersionIds: [], outputVersionIds: [], settings: {}, instruction: '', requestHash: id, backendJobIds: [], message: '', localOnly: false, ...extra });

test('object chip badge: 확인 필요 > 진행 중 > 실패 (latest only); nothing when settled', () => {
  const ws = (tasks: GraphicsTask[]) => ({ tasks, deliveries: [] as any[] });
  assert.equal(graphicsObjectBadge(ws([]), 'o'), undefined);
  assert.equal(graphicsObjectBadge(ws([task('a', 'review', '1')]), 'o'), undefined);
  assert.equal(graphicsObjectBadge(ws([task('a', 'running', '1')]), 'o')?.label, '진행 중');
  assert.equal(graphicsObjectBadge(ws([task('a', 'running', '1'), task('b', 'awaiting_approval', '2')]), 'o')?.label, '확인 필요');
  assert.equal(graphicsObjectBadge(ws([task('a', 'submission_unknown', '1')]), 'o')?.label, '확인 필요');
  assert.equal(graphicsObjectBadge(ws([task('a', 'review', '1'), task('b', 'failed', '2')]), 'o')?.label, '실패');
  assert.equal(graphicsObjectBadge(ws([task('a', 'failed', '1'), task('b', 'review', '2')]), 'o'), undefined, 'a later success clears an old failure');
  assert.equal(graphicsObjectBadge({ tasks: [], deliveries: [{ objectId: 'o', status: 'queued' }] as any }, 'o')?.label, '진행 중');
  assert.equal(graphicsObjectBadge(ws([task('a', 'running', '1')]), 'other'), undefined);
});

test('style guide summary and auto-incremented project names', () => {
  assert.equal(styleGuideSummary(undefined), undefined);
  assert.equal(styleGuideSummary({}), undefined);
  assert.equal(styleGuideSummary({ genre: 'fantasy', style: 'anime', palette: 'bright' }), '판타지 · 애니풍 · 밝은 색');
  assert.equal(styleGuideSummary({ genre: 'fantasy', referenceVersionIds: ['a', 'b'] }), '판타지 · 참고 2장');
  assert.equal(styleGuideSummary({ referenceVersionIds: ['a'] }), '참고 이미지 1장');
  assert.equal(nextProjectName([]), '새 프로젝트 01');
  assert.equal(nextProjectName(['새 프로젝트 01', '새 프로젝트 03']), '새 프로젝트 02');
  assert.equal(nextProjectName(['새 무기 01'], '새 무기'), '새 무기 02');
});
