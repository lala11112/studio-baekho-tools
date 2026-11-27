import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Pencil, Plus, Search } from 'lucide-react';
import type { Project } from '../../shared/types';

/**
 * 3D 모델링 위쪽 줄의 프로젝트 고르기: app-style popover (same pattern as ManualToolMenu).
 * Rows: name + meta ("오브젝트 3 · 11월 27일"), newest first, current one checked, [✎ 이름 바꾸기] per row,
 * a search box above 8 projects, "+ 새 프로젝트" at the bottom. Outside click / Esc closes.
 * The original <select> stays visually hidden with the same value/handler for scripts and a11y tools.
 */
export function ProjectPicker({ projects, currentId, meta, activity, onPick, onNew, onRename }: {
  projects: Project[];
  currentId: string;
  meta: (project: Project) => string;
  activity: (project: Project) => string;
  onPick: (project: Project) => void;
  onNew: () => void;
  onRename: (project: Project) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const current = projects.find(project => project.id === currentId);
  useEffect(() => {
    if (!open) { setQuery(''); return; }
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); trigger.current?.focus(); } };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [open]);
  const sorted = [...projects].sort((a, b) => activity(b).localeCompare(activity(a)));
  const needle = query.trim().toLowerCase();
  const rows = needle ? sorted.filter(project => project.name.toLowerCase().includes(needle)) : sorted;
  return <div className="ps-project-picker" ref={root}>
    <button ref={trigger} type="button" className={`ps-project-trigger${open ? ' is-open' : ''}`} aria-haspopup="menu" aria-expanded={open} data-testid="project-picker"
      title={current ? `${current.name} · ${meta(current)}` : '프로젝트를 선택하세요'} onClick={() => setOpen(value => !value)}>
      <span>{current ? current.name : '프로젝트를 선택하세요'}</span>
      {current?.demo && <small>데모</small>}
      <ChevronDown size={15} aria-hidden="true" />
    </button>
    {open && <div className="ps-project-menu" role="menu" aria-label="작업 프로젝트">
      {projects.length > 8 && <label className="ps-project-search"><Search size={15} aria-hidden="true" /><input autoFocus aria-label="프로젝트 검색" placeholder="프로젝트 이름" value={query} onChange={event => setQuery(event.target.value)} /></label>}
      <div className="ps-project-rows">
        {rows.map(project => <div className={`ps-project-row${project.id === currentId ? ' is-current' : ''}`} key={project.id}>
          <button type="button" role="menuitemradio" aria-checked={project.id === currentId} onClick={() => { setOpen(false); onPick(project); }}>
            <span><strong>{project.name}{project.demo ? ' · 데모' : ''}</strong><small>{meta(project)}</small></span>
            {project.id === currentId && <Check size={16} aria-hidden="true" />}
          </button>
          <button type="button" className="ps-project-rename" aria-label={`${project.name} 이름 바꾸기`} title="이름 바꾸기" onClick={() => { setOpen(false); onRename(project); }}><Pencil size={14} aria-hidden="true" /></button>
        </div>)}
        {!rows.length && <p className="ps-project-empty">맞는 프로젝트가 없어요</p>}
      </div>
      <button type="button" className="ps-project-new" onClick={() => { setOpen(false); onNew(); }}><Plus size={15} aria-hidden="true" /> 새 프로젝트</button>
    </div>}
    <select className="ps-visually-hidden" tabIndex={-1} aria-label="작업 프로젝트" value={currentId} onChange={event => { const project = projects.find(item => item.id === event.target.value); if (project) onPick(project); }}>
      <option value="" disabled>프로젝트를 선택하세요</option>
      {projects.map(project => <option value={project.id} key={project.id}>{project.name}{project.demo ? ' · 데모' : ''}</option>)}
    </select>
  </div>;
}
