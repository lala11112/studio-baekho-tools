import type { GraphicsTask, GraphicsWorkspace, ProjectStyleGuide } from '../../shared/graphics';

export type ObjectBadge = { label: '진행 중' | '확인 필요' | '실패'; tone: 'running' | 'review' | 'error' };

/** One short state word for an object chip. Presentation only; never changes data. */
export function graphicsObjectBadge(workspace: Pick<GraphicsWorkspace, 'tasks' | 'deliveries'> & Partial<Pick<GraphicsWorkspace, 'autoRigRuns'>>, objectId: string): ObjectBadge | undefined {
  // The automatic boundary inspection is background upkeep, not the state of the object.
  const tasks = workspace.tasks.filter(task => task.objectId === objectId && task.taskId !== 'LOCAL_PLANAR_INSPECT');
  if (tasks.some(task => task.status === 'awaiting_approval' || task.status === 'submission_unknown' || task.status === 'running' && task.runtimeApproval)) return { label: '확인 필요', tone: 'review' };
  if (tasks.some(task => task.status === 'running') || (workspace.autoRigRuns ?? []).some(run => run.objectId === objectId && run.state === 'running')
    || workspace.deliveries.some(delivery => delivery.objectId === objectId && delivery.status === 'queued')) return { label: '진행 중', tone: 'running' };
  const latest = [...tasks].sort((a: GraphicsTask, b: GraphicsTask) => b.createdAt.localeCompare(a.createdAt))[0];
  if (latest?.status === 'failed') return { label: '실패', tone: 'error' };
  return undefined;
}

/** Local labels until the shared option lists land in shared/graphics-creation.ts. */
export const styleGuideGenres: [string, string][] = [['fantasy', '판타지'], ['scifi', 'SF'], ['modern', '현대'], ['historical', '역사'], ['postapoc', '아포칼립스'], ['horror', '호러'], ['cute', '귀여운'], ['custom', '기타']];
export const styleGuideStyles: [string, string][] = [['stylized', '스타일화'], ['lowpoly', '로우폴리'], ['anime', '애니풍'], ['realistic', '사실적']];
export const styleGuidePalettes: [string, string][] = [['bright', '밝은 색'], ['muted', '차분한 색'], ['dark', '어두운 색'], ['pastel', '파스텔'], ['reference', '참고 이미지 색']];

/** "판타지 · 애니풍 · 밝은 색" or undefined when nothing is set. */
export function styleGuideSummary(guide: ProjectStyleGuide | undefined): string | undefined {
  if (!guide) return undefined;
  const label = (list: [string, string][], value?: string) => list.find(([id]) => id === value)?.[1];
  const words = [label(styleGuideGenres, guide.genre), label(styleGuideStyles, guide.style), label(styleGuidePalettes, guide.palette)].filter(Boolean) as string[];
  const references = guide.referenceVersionIds?.length ?? 0;
  if (!words.length && !references && !guide.notes?.trim()) return undefined;
  if (!words.length) return references ? `참고 이미지 ${references}장` : '메모만 있음';
  return words.join(' · ') + (references ? ` · 참고 ${references}장` : '');
}

/** New project names: "새 프로젝트 01", "새 프로젝트 02", … skipping names already used. */
export function nextProjectName(existing: string[], base = '새 프로젝트'): string {
  const used = new Set(existing.map(name => name.trim()));
  for (let index = 1; index < 1000; index++) {
    const name = `${base} ${String(index).padStart(2, '0')}`;
    if (!used.has(name)) return name;
  }
  return `${base} ${Date.now()}`;
}
