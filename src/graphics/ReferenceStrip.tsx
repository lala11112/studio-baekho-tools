import { useEffect, useRef, useState, type DragEvent } from 'react';
import { FolderInput, ImagePlus, Images, X } from 'lucide-react';
import type { AssetVersion, GraphicsObject, GraphicsWorkspace } from '../../shared/graphics';

type ReferenceRole = GraphicsObject['references'][number]['role'];
const roleLabels: [ReferenceRole, string][] = [['appearance', '외형'], ['style', '스타일'], ['dimensions', '비율'], ['motion', '동작']];
const imageFile = (version: AssetVersion | undefined) => version?.files.find(file => /\.(png|jpe?g|webp)$/i.test(file.path));
const isImageName = (name: string) => /\.(png|jpe?g|webp)$/i.test(name);

/**
 * 참고 이미지 (image step): thumbnails with a role (외형 · 스타일 · 비율 · 동작) and ✕, plus [참고 추가] →
 * 파일에서 가져오기 (OS picker) / 프로젝트 이미지에서 고르기. Image files can also be dropped on the strip.
 * References are links only: removing one never deletes the version.
 */
export function ReferenceStrip({ projectId, object, workspace, disabled, onImportFiles, onAdd, onRemove, onRole }: {
  projectId: string;
  object: GraphicsObject;
  workspace: GraphicsWorkspace;
  disabled: boolean;
  /** Import image files as references. `paths` come from drag & drop when the desktop bridge can resolve them. */
  onImportFiles: (paths?: string[]) => void;
  onAdd: (versionIds: string[]) => void;
  onRemove: (reference: GraphicsObject['references'][number]) => void;
  onRole: (reference: GraphicsObject['references'][number], role: ReferenceRole) => void;
}) {
  const [menu, setMenu] = useState<'closed' | 'menu' | 'project'>('closed');
  const [dragging, setDragging] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (menu === 'closed') return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setMenu('closed'); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [menu]);
  const linked = new Set(object.references.map(reference => reference.versionId));
  const projectImages = workspace.versions.filter(version => imageFile(version) && !linked.has(version.id) && !workspace.objects.find(item => item.id === version.objectId)?.trashedAt);
  const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer.types).includes('Files');
  const drop = (event: DragEvent) => {
    event.preventDefault(); setDragging(false);
    if (disabled) return;
    const resolve = (window.desktop as unknown as { pathForFile?: (file: File) => string }).pathForFile;
    const files = Array.from(event.dataTransfer.files).filter(file => isImageName(file.name));
    if (!files.length) return;
    const paths = resolve ? files.map(file => resolve(file)).filter(Boolean) : [];
    onImportFiles(paths.length ? paths : undefined);
  };
  return <div ref={root} className={`gs-reference-strip is-compact${dragging ? ' is-dragging' : ''}`} data-testid="graphics-reference-strip"
    onDragOver={event => { if (!hasFiles(event)) return; event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setDragging(true); }}
    onDragLeave={event => { if (!root.current?.contains(event.relatedTarget as Node)) setDragging(false); }}
    onDrop={drop}>
    <div title="외형·스타일 참고로만 사용합니다. 원본은 바뀌지 않습니다. 이미지 파일을 여기에 끌어 놓아도 돼요.">
      <strong>{dragging ? '여기에 놓으면 참고로 추가해요' : `참고 이미지 ${object.references.length}`}</strong>
    </div>
    {object.references.map(reference => {
      const version = workspace.versions.find(item => item.id === reference.versionId);
      const file = imageFile(version);
      if (!file) return null;
      return <span className="gs-reference-chip" key={`${reference.versionId}-${reference.role}`}>
        <img className="gs-reference-thumb" alt={version?.label ?? '참고 원본'} src={window.desktop.assetUrl(projectId, file.path)} />
        <select aria-label={`${version?.label ?? '참고 원본'} 참고 역할`} value={reference.role} disabled={disabled} onChange={event => onRole(reference, event.target.value as ReferenceRole)}>
          {roleLabels.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <button type="button" className="gs-icon-clear" disabled={disabled} aria-label={`${version?.label ?? '참고 원본'} 참고 지우기`} title="참고에서 빼기 · 원본은 유지" onClick={() => onRemove(reference)}>
          <X size={14} aria-hidden="true" />
        </button>
      </span>;
    })}
    <span className="gs-reference-add">
      <button type="button" data-testid="graphics-reference-add" aria-expanded={menu !== 'closed'} disabled={disabled} onClick={() => setMenu(open => open === 'closed' ? 'menu' : 'closed')}>
        <ImagePlus size={15} aria-hidden="true" /> 참고 추가
      </button>
      {menu === 'menu' && <span className="gs-reference-menu" role="menu" aria-label="참고 추가">
        <button type="button" role="menuitem" data-testid="graphics-reference-from-file" onClick={() => { setMenu('closed'); onImportFiles(); }}><FolderInput size={15} aria-hidden="true" /> 파일에서 가져오기</button>
        <button type="button" role="menuitem" data-testid="graphics-reference-from-project" disabled={!projectImages.length} onClick={() => setMenu('project')}><Images size={15} aria-hidden="true" /> 프로젝트 이미지에서 고르기</button>
        <small>이미지 파일을 이 줄에 끌어 놓아도 돼요</small>
      </span>}
      {menu === 'project' && <span className="gs-reference-menu is-grid" role="group" aria-label="프로젝트 이미지에서 고르기" data-testid="graphics-reference-project-picker">
        {projectImages.slice(0, 24).map(version => <button type="button" key={version.id} title={version.label} aria-label={`${version.label} 참고로 추가`} onClick={() => { setMenu('closed'); onAdd([version.id]); }}>
          <img alt="" src={window.desktop.assetUrl(projectId, imageFile(version)!.path)} />
        </button>)}
      </span>}
    </span>
  </div>;
}
