import { memo, useEffect, useRef, useState, type FormEvent } from 'react';
import { Box, ChevronRight, FilePlus2, FolderInput, Palette, Pencil, RotateCcw, Trash2, X } from 'lucide-react';
import type { GraphicsKind, GraphicsObject, GraphicsWorkspace } from '../../shared/graphics';
import { graphicsObjectBadge, styleGuideSummary } from './object-status';

const kinds: Record<GraphicsKind, string> = { character: '캐릭터', weapon: '무기', prop: '소품', environment: '환경', sprite: '2D 스프라이트', ui: 'UI', vfx: 'VFX' };

/**
 * 위쪽 오브젝트 줄: [오브젝트 N] [칩 …] [휴지통 N ▾] [스타일 가이드] [기존 자료 연결] [+ 새 오브젝트].
 * Chips show a state word (진행 중 · 확인 필요 · 실패); the active chip has 이름 바꾸기 and 삭제.
 */
export const ObjectBar = memo(function ObjectBar({ workspace, objectId, disabled, onSelect, onDelete, onRename, onRestore, onEmptyTrash, onNew, onLegacy, onUnlinkLegacy, onStyleGuide }: {
  workspace: GraphicsWorkspace | undefined;
  objectId: string;
  disabled: boolean;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
  onRename: (id: string, name: string) => Promise<boolean>;
  onRestore: (id: string) => void;
  onEmptyTrash: () => void;
  onNew: (trigger: HTMLElement) => void;
  onLegacy: () => void;
  onUnlinkLegacy: () => void;
  onStyleGuide: () => void;
}) {
  const [trashOpen, setTrashOpen] = useState(false);
  const [renaming, setRenaming] = useState<GraphicsObject>();
  const live = workspace?.objects.filter(item => !item.trashedAt) ?? [];
  const trashed = workspace?.objects.filter(item => item.trashedAt) ?? [];
  useEffect(() => { if (!trashed.length) setTrashOpen(false); }, [trashed.length]);
  const style = styleGuideSummary(workspace?.styleGuide);
  return <aside className="gs-objects" aria-label="오브젝트 목록">
    <div className="gs-new-object-action">
      <button type="button" className="gs-primary" data-testid="graphics-new-object" disabled={disabled} onClick={event => onNew(event.currentTarget)}>
        <FilePlus2 size={17} /> 새 오브젝트
      </button>
    </div>
    <div className="gs-section-title"><h2>오브젝트</h2><span>{live.length}</span></div>
    <div className="gs-object-list">
      {live.map(item => {
        const badge = workspace ? graphicsObjectBadge(workspace, item.id) : undefined;
        const active = objectId === item.id;
        return <div className={`gs-object-row${active ? ' is-active' : ''}`} key={item.id}>
          <button className={`gs-object ${active ? 'is-active' : ''}`} aria-pressed={active} data-testid={`graphics-object-${item.id}`} title={item.name} onClick={() => onSelect(item.id)}>
            <Box size={18} />
            <span>
              <strong>{item.name}</strong>
              <small>{badge ? <em className="gs-object-badge" data-tone={badge.tone} data-testid={`graphics-object-badge-${item.id}`}>{badge.label}</em> : null}{kinds[item.kind]} · {workspace!.versions.filter(version => version.objectId === item.id).length}개 버전</small>
            </span>
          </button>
          {active && <button type="button" className="gs-object-rename" aria-label={`${item.name} 이름 바꾸기`} title="이름 바꾸기" data-testid={`graphics-object-rename-${item.id}`} disabled={disabled} onClick={() => setRenaming(item)}>
            <Pencil size={15} aria-hidden="true" />
          </button>}
          {/* 삭제: always visible on the row, never hover-only. Moves to 휴지통 (restorable). */}
          <button type="button" className="gs-object-delete" aria-label={`${item.name} 삭제`} title="삭제" data-testid={`graphics-object-delete-${item.id}`} disabled={disabled} onClick={() => onDelete(item.id)}>
            <Trash2 size={16} aria-hidden="true" />
          </button>
        </div>;
      })}
      {!live.length && <p className="gs-object-empty">오브젝트 없음</p>}
    </div>
    {trashed.length > 0 && <div className="gs-object-trash">
      <button type="button" className="gs-object-trash-toggle" aria-expanded={trashOpen} data-testid="graphics-object-trash-toggle" onClick={() => setTrashOpen(open => !open)}>
        <Trash2 size={15} aria-hidden="true" /> 휴지통 {trashed.length}
        <ChevronRight size={14} aria-hidden="true" className={trashOpen ? 'is-open' : ''} />
      </button>
      {trashOpen && <ul>
        {trashed.map(item => <li key={item.id}>
          <span title={item.name}>{item.name}</span>
          <button type="button" disabled={disabled} data-testid={`graphics-object-restore-${item.id}`} onClick={() => onRestore(item.id)}><RotateCcw size={14} aria-hidden="true" /> 되살리기</button>
        </li>)}
        <li className="gs-object-trash-empty"><button type="button" disabled={disabled} data-testid="graphics-object-trash-empty" onClick={onEmptyTrash}><Trash2 size={14} aria-hidden="true" /> 휴지통 비우기</button></li>
      </ul>}
    </div>}
    <button type="button" className={`gs-style-chip${style ? ' is-set' : ''}`} data-testid="graphics-style-guide" disabled={!workspace} title={style ? `프로젝트 스타일 가이드 · ${style}` : '프로젝트 스타일 가이드를 정하면 모든 오브젝트에 같은 풍을 적용해요'} onClick={onStyleGuide}>
      <Palette size={15} aria-hidden="true" /><span>{style ?? '스타일 가이드 없음 · 설정'}</span>
    </button>
    {objectId === 'legacy' && <button className="gs-legacy" data-testid="graphics-unlink-legacy" disabled={disabled} onClick={onUnlinkLegacy}><X size={15} /> 선택한 오브젝트 연결 해제</button>}
    <button className="gs-legacy" disabled={disabled} onClick={onLegacy}><FolderInput size={15} /> 기존 프로젝트 자료 연결</button>
    {renaming && <RenameDialog object={renaming} disabled={disabled} onClose={() => setRenaming(undefined)} onSave={async name => { if (await onRename(renaming.id, name)) setRenaming(undefined); }} />}
  </aside>;
});

function RenameDialog({ object, disabled, onClose, onSave }: { object: GraphicsObject; disabled: boolean; onClose: () => void; onSave: (name: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(object.name);
  useEffect(() => { const element = dialog.current; if (element && !element.open) element.showModal(); element?.querySelector('input')?.select(); }, []);
  const trimmed = name.trim();
  const submit = (event: FormEvent) => { event.preventDefault(); if (trimmed && trimmed !== object.name && !disabled) onSave(trimmed); };
  return <dialog ref={dialog} className="gs-unity-target-dialog gs-rename-dialog" aria-labelledby="gs-rename-title" data-testid="graphics-object-rename-dialog"
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <form onSubmit={submit}>
      <header><h2 id="gs-rename-title">이름 바꾸기</h2><button type="button" aria-label="이름 바꾸기 닫기" onClick={onClose}><X size={18} /></button></header>
      <label htmlFor="gs-rename-input">오브젝트 이름</label>
      <input id="gs-rename-input" value={name} maxLength={100} disabled={disabled} onChange={event => setName(event.target.value)} />
      <footer><button type="button" onClick={onClose}>취소</button><button type="submit" className="gs-primary" data-testid="graphics-object-rename-save" disabled={disabled || !trimmed || trimmed === object.name}>저장</button></footer>
    </form>
  </dialog>;
}
