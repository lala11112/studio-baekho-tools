import { useEffect, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import type { AssetVersion, GraphicsWorkspace, ProjectStyleGuide } from '../../shared/graphics';
import { styleGuideGenres, styleGuidePalettes, styleGuideStyles } from './object-status';

const imageFile = (version: AssetVersion) => version.files.find(file => /\.(png|jpe?g|webp)$/i.test(file.path));

/**
 * 프로젝트 스타일 가이드: 장르 / 표현 / 색감 + 공통 참고 이미지(최대 4장) + 메모(고급 설정).
 * Saving sends one `set-style-guide` action; 해제 sends null. Nothing is generated here.
 */
export function StyleGuideDialog({ projectId, workspace, disabled, onClose, onSave }: {
  projectId: string;
  workspace: GraphicsWorkspace;
  disabled: boolean;
  onClose: () => void;
  onSave: (guide: ProjectStyleGuide | null) => Promise<boolean>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const saved = workspace.styleGuide;
  const [draft, setDraft] = useState<ProjectStyleGuide>(() => ({ ...saved, referenceVersionIds: [...(saved?.referenceVersionIds ?? [])] }));
  const [picking, setPicking] = useState(false);
  useEffect(() => { const element = dialog.current; if (element && !element.open) element.showModal(); }, []);
  const images = workspace.versions.filter(version => imageFile(version) && !workspace.objects.find(object => object.id === version.objectId)?.trashedAt);
  const refs = (draft.referenceVersionIds ?? []).map(id => images.find(version => version.id === id)).filter((version): version is AssetVersion => !!version);
  const toggle = (key: 'genre' | 'style' | 'palette', value: string) => setDraft(current => ({ ...current, [key]: current[key] === value ? undefined : value }));
  const row = (label: string, key: 'genre' | 'style' | 'palette', options: [string, string][]) => <div className="gs-toggle-field">
    <span className="gs-field-label">{label}</span>
    <div className="ui-chips" role="group" aria-label={label}>
      {options.map(([value, text]) => <button type="button" key={value} aria-pressed={draft[key] === value} disabled={disabled} onClick={() => toggle(key, value)}>{text}</button>)}
    </div>
  </div>;
  const clean = (guide: ProjectStyleGuide): ProjectStyleGuide => Object.fromEntries(Object.entries({ ...guide, notes: guide.notes?.trim() || undefined, referenceVersionIds: refs.map(version => version.id) }).filter(([, value]) => value !== undefined && !(Array.isArray(value) && !value.length))) as ProjectStyleGuide;
  return <dialog ref={dialog} className="gs-unity-target-dialog gs-style-dialog" aria-labelledby="gs-style-title" data-testid="graphics-style-guide-dialog"
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <form onSubmit={async event => { event.preventDefault(); if (await onSave(clean(draft))) onClose(); }}>
      <header><div><h2 id="gs-style-title">스타일 가이드</h2><p>새로 만드는 모든 오브젝트에 같은 풍을 적용해요.</p></div><button type="button" aria-label="스타일 가이드 닫기" onClick={onClose}><X size={18} /></button></header>
      {row('장르', 'genre', styleGuideGenres)}
      {row('표현', 'style', styleGuideStyles)}
      {row('색감', 'palette', styleGuidePalettes)}
      <div className="gs-toggle-field">
        <span className="gs-field-label">공통 참고 이미지 · {refs.length}/4</span>
        <div className="gs-style-refs">
          {refs.map(version => <span className="gs-reference-chip" key={version.id}>
            <img className="gs-reference-thumb" alt={version.label} src={window.desktop.assetUrl(projectId, imageFile(version)!.path)} />
            <button type="button" className="gs-icon-clear" aria-label={`${version.label} 빼기`} title="빼기" disabled={disabled} onClick={() => setDraft(current => ({ ...current, referenceVersionIds: (current.referenceVersionIds ?? []).filter(id => id !== version.id) }))}><X size={14} aria-hidden="true" /></button>
          </span>)}
          {refs.length < 4 && images.length > refs.length && <button type="button" aria-expanded={picking} disabled={disabled} onClick={() => setPicking(open => !open)}><Plus size={15} aria-hidden="true" /> 이미지 고르기</button>}
          {!images.length && <small>이 프로젝트에 아직 이미지가 없어요.</small>}
        </div>
        {picking && <div className="gs-style-picker" role="group" aria-label="참고 이미지 고르기">
          {images.filter(version => !refs.includes(version)).slice(0, 24).map(version => <button type="button" key={version.id} title={version.label} aria-label={`${version.label} 참고로 추가`} disabled={disabled || refs.length >= 4}
            onClick={() => { setDraft(current => ({ ...current, referenceVersionIds: [...(current.referenceVersionIds ?? []), version.id].slice(0, 4) })); if (refs.length >= 3) setPicking(false); }}>
            <img alt="" src={window.desktop.assetUrl(projectId, imageFile(version)!.path)} />
          </button>)}
        </div>}
      </div>
      <details className="ui-advanced">
        <summary>고급 설정</summary>
        <div className="ui-advanced-body">
          <label htmlFor="gs-style-notes">메모</label>
          <textarea id="gs-style-notes" rows={3} maxLength={2000} placeholder="예: 두꺼운 외곽선, 손그림 질감" value={draft.notes ?? ''} disabled={disabled} onChange={event => setDraft(current => ({ ...current, notes: event.target.value }))} />
        </div>
      </details>
      <footer>
        {saved && <button type="button" className="gs-quiet-action" data-testid="graphics-style-guide-clear" disabled={disabled} onClick={async () => { if (await onSave(null)) onClose(); }}>해제</button>}
        <button type="button" onClick={onClose}>취소</button>
        <button type="submit" className="gs-primary" data-testid="graphics-style-guide-save" disabled={disabled}>저장</button>
      </footer>
    </form>
  </dialog>;
}
