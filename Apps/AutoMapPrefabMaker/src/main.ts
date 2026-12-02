import './style.css';
import './connections.css';
import './designer.css';
import './variants.css';
import { GenerationMonitor } from './generation-progress';
import './generation-progress.css';
import { createVariantGallery } from './variants';
import { canFixVariant, fixVariant, generateVariants, variantSettings, type MapVariant } from './shared/variants';
import { fixRequestSettings, stripFixRequest } from './shared/fix-request';
import { createDesigner, EXTRA_ROLES } from './designer';
import { DEFAULT_DESIGNER, applyGeneratedFeatures, generationConditionIssues, parseGenerationSettings } from './shared/features';
import { assertManualConcept, conceptMode, conceptForRequest, legacyConcept, parseConceptText } from './shared/concepts';
import { mergeGeneratedRegion } from './shared/editing';
import { defaultAssetScale, matchesScaleScope, scaleAssets, type ScaleScope } from './shared/asset-scaling';
import { buildManifest, createDemoMap, DEFAULT_SETTINGS, FLOOR_THICKNESS_RATIO, MAX_BINDINGS, resolveBinding, validateMap, parseProjectFile, cellHasRole, connectionAt, connectionCells, maximumConnectionWidth, updateConnectionGeometry, addMapConnection } from './shared/map';
import type { AiPreferences, AssetBinding, AssetRole, ClaudeStatus, CodexStatus,GenerationProgress, GenerationRegion, GenerationSettings, GridMap, MapConcept, MapConnection, PrefabAsset, ProjectFile, RecoveryEntry, Tile, UnityBuildStatus, UnityConnectionStatus, ValidationIssue } from './shared/types';
import { mountPreview, type PreviewState, type WalkViewState } from './preview';
import { ROOM_PRESETS, applyRoomPreset, resolveGenerationSettings, setCustomRoomSize } from './shared/room-presets';
import { renderGenerationControls, renderConnectionSizeControls, renderConceptControls, renderConceptResult, updateGenerationControl } from './generation-controls';
import { renderPropLibraryFields, handlePropField, reclassifyPropBinding } from './prop-library';
import { suggestPropDefinition, snapshotPropCatalog, preparePropBoundsImport, applyImportedPropBounds, type PropBoundsCatalog, propValidationIssues, getPropCoverageReport, replacePropInstance, insertPropInstance, removePropInstance, rotatePropInstance } from './shared/props';
import { propYaw, propFrontYaw, normalizePropYaw } from './shared/prop-orientation';
import { getCompositionIssues } from './shared/prop-composition';
import { compositionGenerationIssues } from './shared/composition-diagnostics';
import { synchronizeStructures } from './shared/structures';
import { analyzeLevelDesign } from './shared/level-design';
import { furnishExistingMap, rearrangeMapProps, type FurnishingResult } from './shared/furnishing';
import { importPropCatalogBindings } from './shared/prop-catalog-import';
import { removeWallPlaceholders } from './shared/wall-replacement';
import { importUnityAssetCatalogBindings } from './shared/unity-asset-catalog';
import { followMovedPrefabs } from './shared/prefab-paths';
import { removeAssetBindings } from './shared/asset-deletion';
import { renderWallMountFields, handleWallMountField } from './wall-mount-ui';
import { wallMountIssues } from './shared/wall-mounts';
import { teleportIssues } from './shared/teleport';
import { wallMountGenerationIssues } from './shared/wall-mount-diagnostics';
import { NATIVE, advanced, handleSegClick, installSelectMenus, seg } from './ui-controls';
// Shared motion + primitive tokens (same file the Studio shell uses).
import '../../../src/ui-common.css';
import '../../../src/fonts.css';
// Loaded last: Baekho shell visual system (tokens, layout, motion) over the legacy Map Forge styles.
import './forge-ui.css';

const api = window.baekho;
const root = document.querySelector<HTMLDivElement>('#app')!;
installSelectMenus(root);
let project: ProjectFile = { formatVersion: 1, map: createDemoMap(), settings: applyRoomPreset(DEFAULT_SETTINGS,'medium'), bindings: [] };
let assets: PrefabAsset[] = [];
let projectPath = '';
let importedPropCatalog: PropBoundsCatalog | null = null;
let unityCatalogReport: { summary: string; counts: { label: string; added: number; updated: number }[]; details: { path: string; reason: string }[]; warnings: string[] } | null = null;
let propCatalogRole: 'prop' | 'decoration' | 'vegetation' | 'light' = 'prop';
let furnishProps = true, furnishDecorations = true, rearrangeUnknown = false;
let furnishingResult: { map: GridMap; result: FurnishingResult | ReturnType<typeof rearrangeMapProps> } | undefined;
let wallGenerationReport: { map: GridMap; count: number; temporary: number; issues: ValidationIssue[] } | undefined;
let view: '3d' | 'grid' | 'image' | 'variants' = '3d';
let variantCount = 3;
let candidates: MapVariant[] = [];
const savedCandidateIds = new Set<string>();
let brush: Tile = '.';
let editMode: 'select' | 'paint' | 'height' = 'select';
let brushHeight = 0;
let selected: { x: number; row: number } | null = null;
let rightTab: 'cell' | 'assets' | 'connections' | 'design' | 'export' = 'cell';
let renderedRightTab: 'cell' | 'assets' | 'connections' | 'design' | 'export' = rightTab;
let newAssetRole: AssetRole = 'floor', newAssetGuid = '';
let bulkScope: ScaleScope = 'tiles', bulkMode: 'set' | 'multiply' = 'set';
type DeleteScope = AssetRole | 'all' | 'props';
let bulkDeleteScope: DeleteScope = 'prop';
let pendingAssetDeletion: { ids: string[]; label: string; placements: number } | null = null;
const bulkAxes = { x: '2', y: '', z: '2' };
let busy = false, isSample = true, dirty = false;
let taskCancelable = true;
const DEFAULT_UNITY_ENDPOINT = 'http://127.0.0.1:8080/mcp';
let unityEndpoint = DEFAULT_UNITY_ENDPOINT;
try { unityEndpoint = localStorage.getItem('baekho.unityEndpoint') || DEFAULT_UNITY_ENDPOINT; } catch { /* Storage is optional in browser previews. */ }
let unityConnection: UnityConnectionStatus | undefined;
/** Set when a Unity request showed that the MCP server is off, so its button is offered. */
let serverHint = false;
let unityBuild: UnityBuildStatus | undefined;
/** Request whose give-up confirmation is open; never carries over to another request. */
let unityAbandonAsked: string | undefined;
/** 3D preview walking; the place is kept across re-renders while it stays on. */
let walking = false, walkState: WalkViewState | undefined;
let unityWorking = false;
let unityStage: UnityBuildStatus['stage'] | undefined;
const unitySupported = () => !!api?.getUnityStatus && !!api?.prepareUnityIntegration && !!api?.startUnityPrefabBuild && !!api?.getUnityPrefabBuild;
const unresolvedUnityBuild = () => unityBuild?.state === 'running' || unityBuild?.state === 'unknown';
function resetUnityConnection() {
  unityConnection = undefined;
  unityCatalogReport = null;
  if (!unresolvedUnityBuild()) unityBuild = undefined;
}
let codex: CodexStatus = { state: 'missing', message: '설치된 Codex 연결을 확인하고 있습니다.', models: [] };
let codexChecking = false, codexDialogOpen = false, loginPending = false;
let aiPrefs: AiPreferences = { analysisProvider: 'claude', claudeModel: '' };
let claudeStatus: ClaudeStatus = { state: 'missing', message: 'Claude Code 연결을 확인하고 있습니다.' };
let claudeChecking = false, claudeChecked = false;
// No engine choice: concept, analysis and direct layout run on Claude Code whenever it is installed and logged in,
// otherwise on Codex automatically (the main process routes the same way). Blueprint images always use Codex.
const useClaude = () => !!api?.getClaudeStatus && claudeStatus.state === 'ready';
let loginDeadline = 0;
let loginTimer: ReturnType<typeof setTimeout> | undefined;
let status = '준비됨 · 샘플 맵';
let statusError = false;
let preview: ReturnType<typeof mountPreview> | undefined;
let previewState: PreviewState | undefined;
type EditSnapshot = Pick<ProjectFile, 'map' | 'bindings' | 'settings' | 'blueprintDataUrl' | 'generationDraft' | 'concept'>;
let attemptConcept: MapConcept | undefined;
const history: EditSnapshot[] = [], future: EditSnapshot[] = [];
const roles: { role: AssetRole; label: string; symbol: string; note: string }[] = [
  { role: 'floor', label: '바닥', symbol: '▱', note: '통행 셀 아래 배치' },
  { role: 'wall', label: '벽', symbol: '▥', note: '한 셀을 채우는 벽 블록' },
  { role: 'door', label: '문', symbol: 'Π', note: '기본 통과 방향 +Z' },
  { role: 'prop', label: '소품', symbol: '◇', note: '통행을 막는 장식' },
  { role: 'stair', label: '계단', symbol: '▤', note: '+Z 방향으로 오르는 계단. 오름폭과 프리팹 크기를 맞추세요' },
  ...EXTRA_ROLES,
];
const colors: Record<Tile, string> = { _: '#EEF0F3', '.': '#DDE2E9', '#': '#3F4652', D: '#E3A23A', P: '#D9774F', R:'#8F74C6', B:'#A9804F' };
const tileLabels: Record<Tile, string> = { '.': '바닥', '#': '벽', D: '문', P: '소품', R:'계단', B:'다리', _: '지우기' };
const directions = [{ value:0, label:'↑ 북쪽 / +Z', arrow:'↑', dx:0, dr:-1 }, { value:90, label:'→ 동쪽 / +X', arrow:'→', dx:1, dr:0 }, { value:180, label:'↓ 남쪽 / −Z', arrow:'↓', dx:0, dr:1 }, { value:270, label:'← 서쪽 / −X', arrow:'←', dx:-1, dr:0 }] as const;
const escape = (value: unknown) => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const snapshot = (): EditSnapshot => structuredClone({ map: project.map, bindings: project.bindings, settings: project.settings, blueprintDataUrl: project.blueprintDataUrl, generationDraft: project.generationDraft, concept: project.concept });
const disabled = () => busy ? 'disabled' : '';
let generationCancelled = false;
// The candidate last handed to the editor can be taken back with one click while nothing else has changed since.
let appliedCandidate: { id: string; label: string; depth: number; map: GridMap } | undefined;
const candidateUndoable = () => !!appliedCandidate && !busy && history.length === appliedCandidate.depth && !future.length && project.map === appliedCandidate.map;
// The request behind the map last generated with missed checks: the AI can be asked to fix that map while it is still shown unchanged.
interface PendingFix { map: GridMap; depth: number; issues: string[]; method: 'image' | 'direct'; settings: GenerationSettings; concept: MapConcept; catalog: AssetBinding[]; region?: GenerationRegion; base?: GridMap }
let pendingFix: PendingFix | undefined;
const currentFix = () => pendingFix && history.length === pendingFix.depth && !future.length && project.map === pendingFix.map ? pendingFix : undefined;
const fixOffered = () => { const fix = currentFix(); return !!fix && aiReadyFor(fix.method === 'image'); };
function renderFixRequest() {
  const fix = currentFix();
  if (!fix || !fixOffered()) return '';
  return `<div class="validation invalid" data-fix-request><strong class="ui-status is-review">AI 결과 검사 ${fix.issues.length}개 미통과</strong><ul>${fix.issues.slice(0, 5).map(issue => `<li>${escape(issue)}</li>`).join('')}${fix.issues.length > 5 ? `<li>외 ${fix.issues.length - 5}개</li>` : ''}</ul><button class="secondary full" data-action="ai-fix" title="같은 방식으로 다시 만들면서 위 문제를 고쳐 달라고 요청합니다 · 사용 한도 차감 · 되돌리기 가능" ${disabled()}>AI에게 고쳐 달라고 하기</button></div>`;
}
const DIALOG_X = '<button type="button" class="fx-x fx-dialog-x" data-dialog-close title="닫기" aria-label="닫기">✕</button>';
const generationMonitor = new GenerationMonitor();
let generationProgressTimer: ReturnType<typeof setInterval> | undefined;
let generationProgressJob = '', generationProgressMethod: 'image' | 'direct' = 'image';
function updateGenerationProgress() {
  const panel = document.querySelector('#generation-timings');
  if (panel) panel.innerHTML = generationMonitor.render();
}
function beginGenerationProgress(method: 'image' | 'direct') {
  generationProgressJob = crypto.randomUUID(); generationProgressMethod = method;
  generationMonitor.begin(method); clearInterval(generationProgressTimer);
  generationProgressTimer = setInterval(updateGenerationProgress, 500);
}
api?.onGenerationProgress?.(event => { generationMonitor.receive(event); updateGenerationProgress(); });
function measureGenerationStage<T>(stage: 'placement' | 'validation', action: () => T): T {
  const started = performance.now();
  const event: GenerationProgress = { id: crypto.randomUUID(), jobId: generationProgressJob, method: generationProgressMethod, stage, state: 'running', elapsedMs: 0 };
  generationMonitor.receive(event); updateGenerationProgress();
  try { const result = action(); event.state = 'completed'; return result; }
  catch (error) { event.state = 'failed'; throw error; }
  finally {
    event.elapsedMs = Math.round(performance.now() - started);
    generationMonitor.receive(event); updateGenerationProgress();
    void api?.recordGenerationStage?.(event).catch(() => undefined);
  }
}
let recoveries: RecoveryEntry[] = [];
let recoveriesOpen = false, recoveryRemoval = '';
let recoveryTimer: ReturnType<typeof setTimeout> | undefined;
/** Every map being edited keeps its own recovery copy. */
let recoveryId: string = crypto.randomUUID();
const detailState = new Map<string, boolean>();
function detailKey(detail: HTMLDetailsElement) {
  const scope = detail.closest<HTMLElement>('[data-asset-card]')?.dataset.assetCard ?? (detail.closest('.left-panel') ? 'create' : `inspect:${rightTab}`);
  const text = (element: Element | null | undefined) => element?.firstChild?.textContent?.split('·')[0].trim() ?? '';
  const panel = detail.closest<HTMLElement>('[data-create-panel]')?.dataset.createPanel ?? '';
  const group = text(detail.closest('.forge-group, fieldset, .asset-adder, [data-wall-settings]')?.querySelector('.forge-group-title, legend, h3, summary'));
  return `${scope}:${panel}:${group}:${text(detail.parentElement?.closest('details')?.querySelector('summary'))}:${text(detail.querySelector('summary'))}`;
}
const designer = createDesigner({
  project: () => project, selected: () => selected, busy: () => busy, render, notify,
  select: cell => { selected = { x: cell.x, row: cell.row }; rightTab = 'design'; },
  commit: edit => {
    const before = snapshot();
    try { edit(); project.map=synchronizeStructures(project.map);const propErrors=[...propValidationIssues(project.map),...wallMountIssues(project.map,project.bindings),...teleportIssues(project.map,project.bindings)].filter(i=>i.severity==='error');if(propErrors.length)throw new Error(propErrors[0].message); project = parseProjectFile(project); history.push(before); if (history.length > 50) history.shift(); future.length = 0; dirty = true; queueRecovery(); render(); }
    catch (e) { Object.assign(project, before); throw e; }
  },
  openComparison: async () => { const result = await requireDesktop().openComparisonProject(); if (result) view = '3d'; return result; },
  regenerate: () => runGeneration('region'),
});
const gallery = createVariantGallery({
  busy: () => busy, render,
  apply: candidate => {
    if (busy || candidate.status !== 'ready' || !candidate.project) return;
    try {
      const checked = parseProjectFile(structuredClone(candidate.project));
      startRecovery(); markHistory(); project = checked; appliedCandidate = { id: candidate.id, label: candidate.label, depth: history.length, map: checked.map }; attemptConcept = undefined; isSample = false; selected = null; designer.reset(); previewState = undefined; view = '3d';
      wallGenerationReport = { map: checked.map, count: checked.map.fixtures?.filter(f => f.wall).length ?? 0, temporary: checked.map.fixtures?.filter(f => f.wall?.placeholder).length ?? 0, issues: wallMountGenerationIssues(checked.map, checked.settings, checked.bindings) };
      notify(`${candidate.label}를 편집 화면에 적용했습니다. ${candidate.issues?.length ? `오른쪽 ‘확인 필요’ ${candidate.issues.length}개를 고치면 내보낼 수 있습니다. ` : ''}되돌리기로 이전 맵을 복원할 수 있습니다.`, !!candidate.issues?.length); render();
    } catch (error) { notify(error instanceof Error ? error.message : String(error), true); }
  },
  applied: () => candidateUndoable() ? appliedCandidate!.id : '',
  canFix: candidate => canFixVariant(candidate) && aiReadyFor(candidate.request!.settings.generationMethod !== 'direct'),
  fix: candidate => runVariantFix(candidate.id),
  unapply: () => { if (!candidateUndoable()) return; const label = appliedCandidate!.label; appliedCandidate = undefined; notify(`${label} 사용을 취소하고 이전 맵으로 돌아갔습니다.`); undo(); },
  save: async selectedCandidates => {
    if (busy) return;
    await task(async () => {
      const chosen = selectedCandidates.filter(candidate => candidate.status === 'ready' && candidate.project);
      if (!chosen.length) throw new Error('저장할 후보를 먼저 체크하세요.');
      const path = await requireDesktop().saveProjects(chosen.map(candidate => structuredClone(candidate.project!)));
      if (path) {
        chosen.forEach(candidate => savedCandidateIds.add(candidate.id));
        notify(`${chosen.length}개 후보 저장 완료: ${path} — 압축을 풀면 각 맵을 프로젝트로 열 수 있습니다.`);
      } else notify('후보 저장을 취소했습니다. 선택한 후보는 그대로 남아 있습니다.');
    }, '선택한 맵 후보를 묶어 저장합니다…', false);
  },
});
function queueRecovery() {
  if (!api || !dirty) return;
  clearTimeout(recoveryTimer);
  recoveryTimer = setTimeout(writeRecovery, 1200);
}
function writeRecovery() {
  clearTimeout(recoveryTimer); recoveryTimer = undefined;
  void api?.saveRecovery(structuredClone(project), recoveryId).catch(error => notify(`자동 복구 저장 실패: ${String(error)}`, true));
}
/** Call before another map takes the place of this one: the last edits are kept under this map's own copy. */
function startRecovery(id: string = crypto.randomUUID()) {
  if (recoveryTimer !== undefined) writeRecovery();
  recoveryId = id;
}
/** A map saved to a file no longer needs its copy. */
function finishRecovery() {
  clearTimeout(recoveryTimer); recoveryTimer = undefined;
  const id = recoveryId;
  recoveries = recoveries.filter(entry => entry.id !== id);
  void api?.removeRecovery(id).catch(error => notify(`자동 복구 사본을 정리하지 못했습니다: ${String(error)}`, true));
}
function recoveryNote(): string {
  if (!recoveries.length) return '';
  const when = (entry: RecoveryEntry) => new Date(entry.savedAt).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const only = recoveries.length === 1 ? ` · ${escape(recoveries[0].name)}` : '';
  const rows = recoveriesOpen ? `<ul class="recovery-list">${recoveries.map(entry => `<li><strong>${escape(entry.name)}</strong><span>${entry.unreadable ? '' : `${entry.width} × ${entry.height}셀 · `}${when(entry)}</span><button data-action="recover" data-recovery="${entry.id}" ${busy || entry.unreadable ? 'disabled' : ''}>복구</button><button data-action="remove-recovery" data-recovery="${entry.id}" ${disabled()}>${recoveryRemoval === entry.id ? '정말 지우기' : '지우기'}</button></li>`).join('')}</ul>` : '';
  return `<div class="recovery-note"><span>저장하지 않은 맵 ${recoveries.length}개${only}</span><button data-action="toggle-recoveries" aria-expanded="${recoveriesOpen}">${recoveriesOpen ? '접기' : '보기'}</button><button data-action="dismiss-recovery">닫기</button></div>${rows}`;
}
async function runGeneration(mode: 'all' | 'region' | 'image' | 'extract' | 'fix') {
  if (busy) return;
  // 'fix' repeats the request behind the shown map (same method, region and concept) with its failed checks appended.
  const fix = mode === 'fix' ? currentFix() : undefined;
  if (mode === 'fix' && !fix) { notify('AI에게 고쳐 달라고 할 결과가 없습니다. 맵을 다시 만들어 주세요.', true); render(); return; }
  const plannedMethod = fix ? fix.method : mode === 'image' || mode === 'extract' ? 'image' : project.settings.generationMethod ?? 'image';
  if (!aiReadyFor(plannedMethod === 'image' && mode !== 'extract')) { openCodexDialog(); return; }
  const region = fix ? fix.region ?? null : mode === 'region' ? designer.selection() : mode === 'extract' ? project.generationDraft?.region ?? null : null;
  if (mode === 'region' && !region) { notify('다시 만들 영역을 먼저 선택하세요.', true); return; }
  if (!region && project.map.lockedCells?.length) { notify('보호한 영역이 있습니다. 선택 영역 재생성을 사용하거나 잠금을 해제하세요.', true); return; }
  generationCancelled = false; attemptConcept = undefined;
  const method = fix ? fix.method : mode === 'image' || mode === 'extract' ? 'image' : project.settings.generationMethod ?? 'image';
  if (method === 'image' && mode !== 'extract' && codex.imageGeneration === false) {
    notify('현재 Codex 연결은 이미지 생성을 지원하지 않습니다. 빠른 생성 방식을 선택하거나 연결 설정을 확인해 주세요.', true); return;
  }
  const requestModel = fix ? fix.settings.codexModel : mode === 'extract' ? project.generationDraft?.settings.codexModel ?? project.settings.codexModel : project.settings.codexModel;
  if (method === 'image' && mode !== 'image' && !useClaude() && lacksImageInput(requestModel)) {
    notify('선택한 모델은 이미지 입력을 지원하지 않습니다. 이미지 입력 모델을 선택하거나 빠른 생성 방식을 사용해 주세요.', true); return;
  }
  beginGenerationProgress(method);
  await task(async () => {
    const draft = mode === 'extract' ? project.generationDraft : undefined;
    // A region repair merges into the map the region was first generated from, so the rest stays as it was.
    const base = fix?.base ?? project.map;
    let settings = parseGenerationSettings(structuredClone(fix ? fixRequestSettings(fix.settings, fix.issues) : draft?.settings ?? project.settings));
    if(mode!=='extract'&&!fix&&!region)settings=resolveGenerationSettings({...settings,sizeResolved:false});
    // A repair keeps the person's current editable settings; only the map is replaced.
    const preferences = structuredClone(fix ? project.settings : draft?.preferences ?? (draft ? { ...draft.settings, prompt: project.settings.prompt, conceptMode: project.settings.conceptMode } : settings));
    settings.generationMethod = method;
    const catalog=structuredClone(fix?fix.catalog:mode==='extract'&&project.generationDraft?.catalog?project.generationDraft.catalog:snapshotPropCatalog(project.bindings));
    const conceptCatalog = structuredClone(project.bindings);
    if (region && !draft && !fix) {
      settings.width = project.map.width; settings.height = project.map.height;
      settings.cellSize = project.map.cellSize; settings.maxStepHeight = project.map.maxStepHeight;
      settings.connectionCount = project.map.connections.length;
      delete settings.connectionWidth; delete settings.connectionHeight;
      settings.sizeMode='custom';settings.sizeResolved=true;
    }
    let concept: MapConcept | undefined;
    if (fix) concept = structuredClone(fix.concept);
    else if (mode === 'extract') {
      concept = draft?.concept ?? (draft ? legacyConcept(draft.settings) : project.concept ?? legacyConcept(settings));
      if (!concept) throw new Error('이 설계도의 컨셉 기록이 없습니다. 새 설계도를 생성해 주세요.');
      if (!draft) settings = conceptForRequest(settings, concept);
    } else {
      assertManualConcept(settings);
      if (conceptMode(settings) === 'manual') concept = { source: 'manual', text: parseConceptText(settings.prompt, 'manual') };
      else if (region && project.concept) concept = structuredClone(project.concept);
      else {
        notify('컨셉 작성 · 선택한 조건에 맞는 맵 컨셉을 작성하고 있습니다…');
        const text = await requireDesktop().generateConcept({ ...settings, prompt: '' }, conceptCatalog, region ? { currentMap: structuredClone(project.map) } : undefined);
        if (generationCancelled) return;
        concept = { source: 'ai', text: parseConceptText(text) };
      }
      settings = conceptForRequest(settings, concept);
    }
    attemptConcept = mode === 'extract' ? undefined : structuredClone(concept); render();
    if (region && !draft && !fix) {
      const within = (c: { x: number; row: number }) => c.x >= region.x && c.x < region.x + region.width && c.row >= region.row && c.row < region.row + region.height;
      const zones = (project.map.zones ?? []).filter(within);
      const heightRows = project.map.elevations.map(values => {
        const runs: { value: number; count: number }[] = [];
        for (const value of values) { const last = runs.at(-1); if (last?.value === value) last.count++; else runs.push({ value, count: 1 }); }
        return runs.map(run => run.count === 1 ? String(run.value) : `${run.value}*${run.count}`).join(',');
      });
      const context = {
        region, rows: project.map.rows, heightRows,
        ramps: project.map.ramps.map(r => [r.x, r.row, r.direction, r.rise]),
        bridges: project.map.bridges?.map(b => [b.x, b.row, b.direction]),
        connections: project.map.connections,
        lockedCells: project.map.lockedCells?.filter(within), zones,
      };
      settings.prompt = `${settings.prompt.split('[BAEKHO REGION CONTEXT]')[0].trim()}\n[BAEKHO REGION CONTEXT]\nRevise only the unlocked selected region; preserve all outside cells and external doors. Reconnect every region boundary to the unchanged map. heightRows use comma-separated heights with value*count run lengths. Ramp tuples are [x,row,direction,rise]; bridge tuples are [x,row,direction]. Use zone coordinates to guide the area purpose. Never create corridors. Current map: ${JSON.stringify(context)}`;
      if (settings.prompt.length > 6000) throw new Error('현재 맵 정보와 설명이 부분 재생성 한도를 넘습니다. 맵 설명을 줄이거나 영역 복사·높이 도구로 편집해 주세요.');
    }
    let image = mode === 'extract' ? (project.generationDraft?.imageDataUrl ?? project.blueprintDataUrl) : undefined;
    if (method === 'image' && !image) {
      notify(fix ? '1/3 · 검사에서 나온 문제를 고치도록 설계도를 다시 만들고 있습니다…' : '1/3 · 선택한 조건으로 설계도를 생성하고 있습니다…');
      image = await requireDesktop().generateImage(settings, region ?? undefined,catalog);
      if (generationCancelled) return;
      project.generationDraft = { imageDataUrl: image, settings: structuredClone(settings), preferences, concept: structuredClone(concept), catalog:structuredClone(catalog), ...(region ? { region: { ...region } } : {}) };
      attemptConcept = undefined;
      dirty = true; queueRecovery();
    }
    if (mode === 'image') { view = 'image'; notify('설계도 초안을 만들었습니다. 배치 만들기로 이어서 진행할 수 있습니다.'); return; }
    if (generationCancelled) return;
    notify(method === 'direct' ? (fix ? '구조 설계 중 · 검사에서 나온 문제를 고친 맵을 만들고 있습니다…' : '구조 설계 중 · 컨셉과 조건으로 지형과 연결을 직접 만들고 있습니다…') : '2/3 · 설계도에서 지형과 연결을 분석하고 있습니다…');
    const candidate = method === 'direct'
      ? await requireDesktop().generateLayout(settings, region ?? undefined, catalog)
      : await requireDesktop().extractLayout(settings, image!, region ?? undefined,catalog);
    if (generationCancelled) return;
    notify('3/3 · 생성 조건과 이동 경로를 확인하고 있습니다…');
    const result = region ? measureGenerationStage('placement', () => mergeGeneratedRegion(base, candidate, region, merged => applyGeneratedFeatures(merged, settings, region,catalog,undefined,base.lockedCells??[]), catalog)) : candidate;
    // A result that misses a check is opened anyway: the problems stay listed and undo brings the previous map back.
    const reviewIssues = measureGenerationStage('validation', () => [...new Set([...validateMap(result, catalog), ...generationConditionIssues(result, settings, region ?? undefined),...(settings.levelDesign?analyzeLevelDesign(result,settings).issues:[])].filter(i => i.severity === 'error').map(i => i.message))]);
    if (!region && result.connections.length !== settings.connectionCount) reviewIssues.unshift(`연결문 수가 요청한 ${settings.connectionCount}개와 다른 ${result.connections.length}개입니다.`);
    const wallIssues = [...wallMountGenerationIssues(result, settings, catalog, region ?? undefined), ...compositionGenerationIssues(result, settings, catalog, region ?? undefined)];
    const wallCount = result.fixtures?.filter(f => f.wall && (!region || f.x >= region.x && f.row >= region.row && f.x < region.x + region.width && f.row < region.row + region.height)).length ?? 0;
    const temporaryWallCount = result.fixtures?.filter(f => f.wall?.placeholder && (!region || f.x >= region.x && f.row >= region.row && f.x < region.x + region.width && f.row < region.row + region.height)).length ?? 0;
    if (!region) startRecovery();
    markHistory(); project.map = result;
    pendingFix = reviewIssues.length && concept ? { map: result, depth: history.length, issues: [...reviewIssues], method, settings: { ...structuredClone(settings), prompt: stripFixRequest(settings.prompt) }, concept: structuredClone(concept), catalog: structuredClone(catalog), ...(region ? { region: { ...region }, base: structuredClone(base) } : {}) } : undefined;
    wallGenerationReport = { map: result, count: wallCount, temporary: temporaryWallCount, issues: wallIssues };
    if (method === 'direct') delete project.blueprintDataUrl;
    else if (!region) project.blueprintDataUrl = image;
    if (!region) project.settings = preferences;
    if (!region || !project.concept) project.concept=structuredClone(concept);
    delete project.generationDraft;
    attemptConcept = undefined;
    isSample = false; selected = null; designer.reset(); view = '3d';
    const complete = fix ? 'AI가 고친 맵을 열었습니다. 되돌리기로 고치기 전 맵으로 돌아갈 수 있습니다.' : region ? '선택 영역을 다시 만들었습니다. 보호 영역과 외부 연결문을 유지했습니다.' : '맵을 생성했습니다. 천장·조명·게임 지점을 확인하고 에셋을 연결하세요.';
    if (reviewIssues.length) { notify(`AI 결과가 검사 ${reviewIssues.length}개를 통과하지 못했지만 버리지 않고 열었습니다. 오른쪽 ‘확인 필요’를 고치거나, AI에게 고쳐 달라고 하거나, 되돌리기로 이전 맵으로 돌아갈 수 있습니다. ${reviewIssues.slice(0, 2).join(' ')}`, true); return; }
    notify(`${complete} 벽 부착물 ${wallCount}개${temporaryWallCount ? ` · 임시 ${temporaryWallCount}개` : ''}.${wallIssues.length ? ` ${wallIssues[0].message} 오른쪽 벽 배치 결과를 확인하세요.` : ''}`);
  }, '맵 생성을 준비하고 있습니다…');
  if (generationCancelled) { attemptConcept=undefined; notify('맵 생성을 취소했습니다. 기존 맵과 저장된 설계도 초안은 유지됩니다.'); render(); }
}

async function runVariantGeneration() {
  if (busy) return;
  if (!aiReadyFor(project.settings.generationMethod !== 'direct')) { openCodexDialog(); return; }
  // Validate the snapshot and requests before replacing an earlier gallery or starting AI work.
  let source: ProjectFile;
  try {
    source = parseProjectFile(structuredClone(project));
    assertManualConcept(source.settings);
    if (conceptMode(source.settings) === 'manual') for (let index = 0; index < variantCount; index++) variantSettings(source.settings, index, variantCount);
  }
  catch (error) { notify(error instanceof Error ? error.message : String(error), true); return; }
  if (candidates.some(candidate => candidate.status === 'ready' && !savedCandidateIds.has(candidate.id))) {
    const dialog = document.querySelector<HTMLDialogElement>('#replace-variants-dialog')!;
    dialog.returnValue = 'cancel';
    const answer = new Promise<boolean>(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'replace'), { once: true }));
    dialog.showModal();
    if (!await answer || busy) return;
  }
  if (source.settings.generationMethod !== 'direct' && codex.imageGeneration === false) {
    notify('현재 Codex 연결은 이미지 생성을 지원하지 않습니다. 빠른 생성 방식을 선택해 주세요.', true); return;
  }
  if (source.settings.generationMethod !== 'direct' && !useClaude() && lacksImageInput(source.settings.codexModel)) {
    notify('선택한 모델은 이미지 입력을 지원하지 않습니다. 이미지 입력 모델을 선택하거나 빠른 생성 방식을 사용해 주세요.', true); return;
  }
  generationCancelled = false; attemptConcept = undefined; savedCandidateIds.clear(); view = 'variants';
  beginGenerationProgress(source.settings.generationMethod ?? 'image');
  await task(async () => {
    const desktop = requireDesktop();
    candidates = await generateVariants(source, variantCount, {
      generateConcept: (settings,catalog,context) => desktop.generateConcept(settings,catalog,context),
      generateImage: (settings,catalog,context) => desktop.generateImage(settings,undefined,catalog,context),
      extractLayout: (settings, image,catalog) => desktop.extractLayout(settings, image,undefined,catalog),
      generateLayout: (settings,catalog,context) => desktop.generateLayout(settings,undefined,catalog,context),
      isCancelled: () => generationCancelled,
      onUpdate: updated => {
        candidates = updated; gallery.setCandidates(candidates);
        const ready = candidates.filter(candidate => candidate.status === 'ready').length;
        const current = candidates.find(candidate => ['concept','image','extract','layout'].includes(candidate.status));
        notify(current ? `후보 ${current.index + 1}/${variantCount} · ${current.status === 'concept' ? '컨셉 작성' : current.status === 'image' ? '설계도 생성' : current.status === 'layout' ? '구조 설계' : '배치 분석'} 중… · ${ready}개 완성` : `후보 ${ready}/${variantCount}개 완성`);
        render();
      },
    });
    gallery.setCandidates(candidates);
    const ready = candidates.filter(candidate => candidate.status === 'ready').length;
    const failed = candidates.filter(candidate => candidate.status === 'error').length;
    const review = candidates.filter(candidate => candidate.status === 'ready' && candidate.issues?.length).length;
    notify(`${generationCancelled ? '생성을 취소했습니다. ' : ''}${ready}개 후보 완성${review ? `(${review}개는 고쳐야 함)` : ''}${failed ? ` · ${failed}개 실패` : ''}. ${ready ? '마음에 드는 후보를 체크하고 선택한 맵을 저장하세요.' : '후보별 안내를 확인해 주세요.'}`, !ready);
  }, `${variantCount}개 맵 후보 생성을 준비합니다…`);
}

/** Re-runs one candidate's request with its missed checks appended; a successful result replaces that candidate. */
async function runVariantFix(id: string) {
  if (busy) return;
  const candidate = candidates.find(item => item.id === id);
  if (!candidate || !canFixVariant(candidate)) return;
  const direct = candidate.request!.settings.generationMethod === 'direct';
  if (!aiReadyFor(!direct)) { openCodexDialog(); return; }
  if (!direct && codex.imageGeneration === false) { notify('현재 Codex 연결은 이미지 생성을 지원하지 않습니다. 연결 설정을 확인해 주세요.', true); return; }
  if (!direct && !useClaude() && lacksImageInput(candidate.request!.settings.codexModel)) { notify('선택한 모델은 이미지 입력을 지원하지 않습니다. 이미지 입력 모델을 선택해 주세요.', true); return; }
  generationCancelled = false;
  beginGenerationProgress(direct ? 'direct' : 'image');
  await task(async () => {
    const desktop = requireDesktop();
    const next = await fixVariant(candidate, candidates, {
      generateImage: (settings, catalog, context) => desktop.generateImage(settings, undefined, catalog, context),
      extractLayout: (settings, image, catalog) => desktop.extractLayout(settings, image, undefined, catalog),
      generateLayout: (settings, catalog, context) => desktop.generateLayout(settings, undefined, catalog, context),
      isCancelled: () => generationCancelled,
      onStatus: stage => notify(`${candidate.label} · ${stage === 'image' ? '설계도를 다시 만드는' : stage === 'extract' ? '배치를 분석하는' : '구조를 다시 설계하는'} 중… 검사에서 나온 문제를 고치고 있습니다.`),
    });
    if (!next || generationCancelled) return;
    if (!candidates.some(item => item.id === id)) { notify('고치는 동안 후보가 목록에서 빠졌습니다. 결과는 쓰지 않았습니다.', true); return; }
    candidates = candidates.map(item => item.id === id ? next : item); savedCandidateIds.delete(id); gallery.setCandidates(candidates);
    notify(next.issues?.length ? `${candidate.label} 후보를 고쳐 다시 만들었지만 검사 ${next.issues.length}개가 남았습니다. ${next.issues.slice(0, 2).join(' ')}` : `${candidate.label} 후보를 AI가 고쳤습니다. 검사를 모두 통과했습니다.`, !!next.issues?.length);
  }, `${candidate.label} 후보를 고쳐 달라고 요청합니다…`);
  if (generationCancelled) { notify('고치기를 취소했습니다. 원래 후보는 그대로입니다.'); render(); }
}

function lacksImageInput(id: string) {
  const selected = id ? codex.models.find(model => model.id === id) : undefined;
  return !!selected?.inputModalities && !selected.inputModalities.includes('image');
}
/** Codex is needed for image generation and whenever Claude Code is unavailable (automatic fallback). */
function aiReadyFor(needsImage: boolean) {
  const claudeSelected = useClaude();
  if ((needsImage || !claudeSelected) && codex.state !== 'ready') return false;
  return !claudeSelected || claudeStatus.state === 'ready';
}
function aiReadyAll() { return codex.state === 'ready' && (!useClaude() || claudeStatus.state === 'ready'); }
function codexLabel() {
  if (codexChecking || claudeChecking || (api?.getClaudeStatus && !claudeChecked)) return 'AI 연결 확인 중…';
  if (!api?.getClaudeStatus) return aiReadyAll() ? 'Codex 연결됨' : 'Codex 연결';
  if (useClaude()) return codex.state === 'ready' ? 'Claude 연결됨' : 'Claude 연결됨 · 이미지용 Codex 연결 필요';
  const reason = claudeStatus.state === 'login-required' ? 'Claude 로그인 필요' : claudeStatus.state === 'error' ? 'Claude 확인 필요' : 'Claude 없음';
  return `${reason} · ${codex.state === 'ready' ? 'Codex로 실행' : 'Codex 연결 필요'}`;
}
function aiMissingLabel() {
  if (codex.state === 'ready') return 'Claude Code 연결 필요';
  if (useClaude()) return '설계도 이미지용 Codex 연결 필요';
  return api?.getClaudeStatus ? 'Claude·Codex 연결 필요' : 'Codex 연결 필요';
}
function engineSummary() {
  const direct = project.settings.generationMethod === 'direct';
  if (useClaude()) return direct ? 'Claude Code가 컨셉 → 구조를 직접 설계합니다' : 'Claude Code가 컨셉 → Codex가 설계도 → Claude Code가 배치 분석';
  return direct ? 'Codex가 컨셉 → 구조를 직접 설계합니다' : 'Codex가 컨셉 → 설계도 → 배치를 차례로 만듭니다';
}
function renderAiProviderSection() {
  if (!api?.getClaudeStatus) return '';
  const locked = busy || claudeChecking ? 'disabled' : '';
  // Connection status only; there is no engine choice. Claude Code runs concept/analysis/layout, Codex the blueprint image.
  return `<div class="section-line"></div><h3>Claude Code</h3>
    <div class="codex-connection ${claudeStatus.state === 'ready' ? 'connected' : ''}"><strong>${claudeChecking ? '<span class="spinner"></span> 연결 확인 중' : claudeStatus.state === 'ready' ? '✓ Claude Code 연결됨' : 'Claude Code 연결 설정'}</strong><p id="claude-status" role="status">${escape(claudeStatus.message)}</p>${claudeStatus.version ? `<small>${escape(claudeStatus.version)}</small>` : ''}</div>
    <label class="field"><span>Claude 모델 (선택)</span><input id="claudeModel" maxlength="100" placeholder="Claude Code 기본 모델 사용 (예: opus, sonnet)" value="${escape(aiPrefs.claudeModel)}" ${locked}></label>
    <details class="advanced"><summary>도움말</summary><p class="caption">Claude Code(claude.exe)가 설치되어 있고 로그인되어 있어야 합니다. 로그인은 터미널에서 claude 실행 후 /login으로 진행합니다.</p></details>
    <div class="row codex-actions"><button data-action="claude-select" ${locked}>Claude 실행 파일 선택</button><button data-action="claude-refresh" ${locked}>Claude 새로고침</button></div>`;
}
async function refreshClaude(selectExecutable = false) {
  const desktop = requireDesktop();
  if (claudeChecking || !desktop.getClaudeStatus) return;
  const wasClaude = useClaude();
  claudeChecking = true; updateCodexControls();
  try { claudeStatus = await (selectExecutable && desktop.selectClaudeExecutable ? desktop.selectClaudeExecutable() : desktop.getClaudeStatus()); }
  catch (error) { claudeStatus = { state: 'error', message: error instanceof Error ? error.message : String(error) }; }
  // Routing (and the summaries that name the engine) changes only when Claude readiness flips.
  finally { claudeChecking = false; claudeChecked = true; updateCodexControls(); if (useClaude() !== wasClaude) render(); }
}
async function saveAiPreferences(next: AiPreferences) {
  const desktop = requireDesktop();
  if (!desktop.setAiPreferences) return;
  try { aiPrefs = await desktop.setAiPreferences(next); }
  catch (error) { notify(error instanceof Error ? error.message : String(error), true); }
  updateCodexControls(); render();
}
function codexModelOptions() { return codex.models.map(model => `<option value="${escape(model.id)}">${escape(model.name)}${model.isDefault ? ' · 기본' : ''}</option>`).join(''); }
function renderCodexDialog() {
  return `${DIALOG_X}<h2>Codex 연결</h2><div class="codex-connection ${codex.state === 'ready' ? 'connected' : ''}"><strong>${codexChecking ? '<span class="spinner"></span> 연결 확인 중' : codex.state === 'ready' ? '✓ ChatGPT 계정 연결됨' : '연결 설정'}</strong><p id="codex-status" role="status">${escape(codex.message)}</p>${codex.version ? `<small>${escape(codex.version)}</small>` : ''}</div>${loginPending ? '<p class="caption codex-login-wait">브라우저 로그인 대기 중<button type="button" class="fx-ghost" data-action="codex-login-cancel" title="이 창에서 기다리기만 멈춥니다">취소</button></p>' : ''}<p class="caption">생성 시 계정의 Codex 사용 한도가 차감됩니다.</p><div class="row codex-actions"><button data-action="codex-select" title="자동으로 찾지 못하면 codex.exe를 선택" ${codexChecking || loginPending ? 'disabled' : ''}>실행 파일 선택</button><button data-action="codex-refresh" ${codexChecking ? 'disabled' : ''}>새로고침</button><span class="spacer"></span><button data-action="close-codex">닫기</button>${codex.state !== 'ready' ? `<button class="primary" data-action="codex-login" ${codexChecking || loginPending || codex.state === 'missing' ? 'disabled' : ''}>ChatGPT 로그인</button>` : ''}</div>${renderAiProviderSection()}`;
}
function updateCodexControls() {
  const button = document.querySelector<HTMLButtonElement>('[data-action="codex"]');
  if (button) { button.innerHTML = `<span class="status-dot" style="background:${aiReadyAll() ? '#16A34A' : '#F59E0B'}"></span>${codexLabel()}`; button.classList.toggle('is-ready', aiReadyAll()); }
  const hint = document.querySelector<HTMLElement>('[data-codex-hint]');
  if (hint) { hint.hidden = aiReadyAll(); hint.textContent = aiMissingLabel(); }
  const dialog = document.querySelector('#codex-dialog');
  if (dialog) dialog.innerHTML = renderCodexDialog();
  const models = document.querySelector('#codex-models');
  if (models) models.innerHTML = codexModelOptions();
}
function closeCodexDialog() {
  codexDialogOpen = false;
  clearTimeout(loginTimer);
  document.querySelector<HTMLDialogElement>('#codex-dialog')?.close();
}
async function refreshCodex(selectExecutable = false) {
  if (codexChecking) return;
  codexChecking = true; updateCodexControls();
  try { codex = await (selectExecutable ? requireDesktop().selectCodexExecutable() : requireDesktop().getCodexStatus()); }
  catch (error) { codex = { state: 'error', message: error instanceof Error ? error.message : String(error), models: [] }; }
  finally {
    codexChecking = false;
    if (codex.state === 'ready') loginPending = false;
    if (loginPending && Date.now() >= loginDeadline) { loginPending = false; codex.message = '로그인 대기 시간이 지났습니다. 브라우저에서 로그인을 마쳤다면 새로고침해 주세요.'; }
    updateCodexControls();
    clearTimeout(loginTimer);
    if (loginPending && codexDialogOpen) loginTimer = setTimeout(() => { void refreshCodex(); }, 3000);
  }
}
function openCodexDialog() {
  codexDialogOpen = true;
  document.querySelector<HTMLDialogElement>('#codex-dialog')!.showModal();
  void refreshCodex();
  void refreshClaude();
}

/** After a scan: registered prefabs that were moved in Unity point to their new place. Returns a note for the status line. */
function followScannedPaths(scanned: PrefabAsset[]): string {
  const result = followMovedPrefabs(project.map, project.bindings, scanned);
  if (!result.moved.length) return '';
  markHistory(); project.map = result.map; project.bindings = result.bindings;
  return ` Unity에서 옮긴 프리팹 ${result.moved.length}개(${result.moved.slice(0, 3).join(', ')}${result.moved.length > 3 ? ' 등' : ''})의 경로를 새 위치로 고쳤습니다.`;
}
function markHistory() { history.push(snapshot()); if (history.length > 50) history.shift(); future.length = 0; dirty = true; queueRecovery(); }
function editMap(edit:()=>void) {
  const before=snapshot();
  try { edit(); project.map=synchronizeStructures(project.map); const errors=[...propValidationIssues(project.map,project.bindings),...wallMountIssues(project.map,project.bindings),...teleportIssues(project.map,project.bindings)].filter(i=>i.severity==='error'); if(errors.length)throw new Error(errors.map(i=>i.message).join(' ')); history.push(before); if(history.length>50)history.shift(); future.length=0;dirty=true;queueRecovery(); }
  catch(error){Object.assign(project,before);notify(error instanceof Error?error.message:String(error),true);}
  render();
}
function notify(message: string, error = false) {
  // Electron wraps main-process errors; show only the message written for the user.
  message = message.replace(/^Error invoking remote method '[^']*': (?:[A-Za-z]*Error: )?/, '');
  status = message; statusError = error;
  const element = document.querySelector('#status');
  if (element) element.textContent = message;
  document.querySelector('.footer')?.classList.toggle('error', error);
}
function requireDesktop() { if (!api) throw new Error('파일과 AI 기능은 데스크톱 앱에서 사용할 수 있습니다. npm run dev로 실행해 주세요.'); return api; }
function validateBindingEdit(value: ProjectFile): ProjectFile {
  const checked = parseProjectFile(value), errors = [...wallMountIssues(checked.map, checked.bindings), ...teleportIssues(checked.map, checked.bindings)].filter(issue => issue.severity === 'error');
  if (errors.length) throw new Error(`${errors[0].message} 기존 배치와 순간이동 지점의 안전 공간을 유지하도록 에셋의 크기·설치 설정을 조정해 주세요.`);
  return checked;
}
async function task(action: () => Promise<void>, message: string, cancelable = true) {
  if (busy) return;
  busy = true; taskCancelable = cancelable; status = message; statusError = false; render();
  try { await action(); } catch (error) { notify(error instanceof Error ? error.message : String(error), true); }
  finally {
    busy = false; taskCancelable = true; queueRecovery(); render();
    if (generationMonitor.active) {
      generationMonitor.finish(generationCancelled ? 'cancelled' : statusError ? 'failed' : 'completed');
      clearInterval(generationProgressTimer);
      updateGenerationProgress();
    }
  }
}
const unityStageLabels: Record<UnityBuildStatus['stage'], string> = {
  checking: '연결 확인', preparing: '스크립트 준비', compiling: '컴파일 대기', building: '맵 생성·NavMesh 베이크',
  completed: '생성 완료', failed: '생성 실패', unknown: '결과 확인 필요',
};
function renderUnityExport(exportIssue: string) {
  const pending = unresolvedUnityBuild(), stage = unityStage ?? unityBuild?.stage;
  const issue = exportIssue ? escape(exportIssue.slice(0, 200)) : !projectPath ? 'Unity 프로젝트 연결 필요' : '';
  const state = unityBuild?.state ?? unityConnection?.state ?? 'unchecked';
  const temporary = project.map.fixtures?.filter(fixture => fixture.wall?.placeholder).length ?? 0;
  const tone = state === 'completed' || state === 'ready' ? 'is-ok' : ['failed', 'error', 'disconnected', 'mismatch', 'no-project'].includes(state) ? 'is-err' : ['unknown', 'running', 'busy', 'needs-setup'].includes(state) ? 'is-review' : '';
  return `<div class="right-footer forge-export"><h2 class="forge-inspector-title">Unity로 내보내기</h2>
    <div class="unity-progress ${unityBuild?.state === 'failed' || unityBuild?.state === 'unknown' ? 'unity-attention' : ''}" data-unity-state="${state}" role="status" aria-live="polite">
      ${stage ? `<strong class="ui-status ${tone}" data-unity-stage="${stage}">${unityStageLabels[stage]}</strong>` : ''}
      <p data-unity-message>${escape((unityWorking || pending ? unityBuild?.message : unityConnection?.message ?? unityBuild?.message) ?? 'Unity Editor와 MCP 서버 실행 필요')}</p>
      ${unityBuild?.error ? `<p class="error-text">${escape(unityBuild.error)}</p>` : ''}
      ${unityConnection?.warnings?.length ? `<p class="caption">${unityConnection.warnings.map(escape).join('<br>')}</p>` : ''}
      ${pending ? `<p class="caption">결과 확인 전에는 새로 만들 수 없습니다.</p><button data-action="unity-build-status" class="full" ${disabled()}>결과 다시 확인</button>${renderUnityAbandon()}` : ''}
    </div>
    ${api?.startUnityServer && (unityConnection?.state === 'disconnected' || serverHint) ? `<button data-action="unity-start-server" class="full" ${busy ? 'disabled' : ''}>MCP 서버 켜기</button><p class="caption">Unity의 Start Server가 안 될 때 백호툴이 대신 켭니다.</p>` : ''}
    <button data-action="unity-build" class="primary full" ${busy || pending || !!exportIssue || !projectPath || !unitySupported() ? 'disabled' : ''}>${unityWorking ? '<span class="spinner"></span>' : ''}Unity에 프리팹 만들기</button>
    ${!unitySupported() && api ? '<p class="caption">최신 데스크톱 앱 필요</p>' : issue ? `<p class="caption">${issue}</p>` : ''}
    ${temporary ? `<button data-action="remove-wall-placeholders" class="full" title="실제 프리팹과 지형은 유지 · 되돌리기 가능" ${busy || pending ? 'disabled' : ''}>임시 부착물 ${temporary}개 빼기</button>` : ''}
    <button data-action="export" class="full" ${busy || !!exportIssue || !projectPath ? 'disabled' : ''}>ZIP으로 내보내기</button>
    <details class="ui-advanced unity-settings"><summary>고급 설정</summary><div class="ui-advanced-body"><label class="field"><span>MCP 주소</span><input id="unityEndpoint" type="url" aria-label="Unity MCP 주소" spellcheck="false" value="${escape(unityEndpoint)}" placeholder="${DEFAULT_UNITY_ENDPOINT}" ${busy || pending ? 'disabled' : ''}></label>
      <div class="row"><button data-action="unity-check" ${busy || !unitySupported() ? 'disabled' : ''}>연결 확인</button><button data-action="unity-prepare" ${busy || pending || !projectPath || !unitySupported() ? 'disabled' : ''}>스크립트 준비</button></div>
      ${unityConnection?.projectPath ? `<p class="caption unity-project-path">${escape(unityConnection.projectPath)}</p>` : ''}
      ${unityBuild?.requestId || unityBuild?.projectPath || unityBuild?.prefabPath || unityBuild?.navMeshPath ? `<dl class="unity-details">
        ${unityBuild?.requestId ? `<div class="unity-request"><dt>요청</dt><dd data-unity-request-id>${escape(unityBuild.requestId)}</dd></div>` : ''}
        ${unityBuild?.projectPath ? `<div><dt>프로젝트</dt><dd>${escape(unityBuild.projectPath)}</dd></div>` : ''}
        ${unityBuild?.prefabPath ? `<div><dt>프리팹</dt><dd data-unity-prefab-path>${escape(unityBuild.prefabPath)}</dd></div>` : ''}
        ${unityBuild?.navMeshPath ? `<div><dt>NavMesh</dt><dd data-unity-navmesh-path>${escape(unityBuild.navMeshPath)}</dd></div>` : ''}</dl>` : ''}
      <p class="caption">AI Navigation 패키지 필요</p>
    </div></details>
  </div>`;
}
function renderUnityAbandon() {
  if (unityBuild?.state !== 'unknown' || !api?.abandonUnityPrefabBuild) return '';
  if (unityAbandonAsked !== unityBuild.requestId) return `<button data-action="unity-build-abandon" class="full" ${disabled()}>결과 확인 포기</button>`;
  return `<p class="caption">Unity의 Assets/Baekho/Generated를 먼저 확인하세요. 포기하면 새로 만들 수 있지만, 이미 만들어진 프리팹이 있으면 하나 더 생깁니다.</p>
    <div class="row"><button data-action="unity-build-abandon-cancel" ${disabled()}>취소</button><button data-action="unity-build-abandon-confirm" ${disabled()}>포기하고 새로 만들기 허용</button></div>`;
}
async function abandonUnityBuild() {
  const current = unityBuild, abandon = api?.abandonUnityPrefabBuild;
  if (busy || !current || !abandon || unityAbandonAsked !== current.requestId) return;
  await task(async () => { showUnityBuild(await abandon(current.requestId)); unityAbandonAsked = undefined; unityConnection = undefined; }, '이전 생성 요청을 정리합니다…', false);
}
function showUnityBuild(value: UnityBuildStatus) {
  const changed = JSON.stringify(unityBuild) !== JSON.stringify(value);
  unityBuild = value; unityStage = undefined;
  notify(value.state === 'completed' ? `Unity 프리팹 생성 완료: ${value.prefabPath ?? value.message}` : value.error ?? value.message, value.state === 'failed' || value.state === 'unknown');
  if (changed) render();
}
async function pollUnityBuild() {
  const desktop = requireDesktop(), deadline = Date.now() + 15 * 60 * 1000;
  while (unityBuild?.state === 'running') {
    if (Date.now() >= deadline) {
      showUnityBuild({ ...unityBuild, state: 'unknown', stage: 'unknown', message: '15분 동안 완료 응답을 받지 못했습니다. 같은 요청의 생성 결과를 다시 확인해 주세요.' });
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 1000));
    const current: UnityBuildStatus = unityBuild;
    try { showUnityBuild(await desktop.getUnityPrefabBuild(current.requestId)); }
    catch (error) {
      showUnityBuild({ ...current, state: 'unknown', stage: 'unknown', message: 'Unity 응답을 받지 못했습니다. 연결을 복구한 뒤 같은 요청의 상태를 확인해 주세요.', error: error instanceof Error ? error.message : String(error) });
    }
  }
}
async function runUnityAction(action: 'build' | 'status' | 'check' | 'prepare') {
  if (busy || !unitySupported() || (action === 'build' && unresolvedUnityBuild())) return;
  // The backend owns preparation and compilation so its request ID also survives a lost response.
  unityWorking = true;
  unityStage = action === 'prepare' ? 'preparing' : 'checking';
  await task(async () => {
    try {
      const desktop = requireDesktop();
      if (action === 'build') {
        unityBuild = undefined; unityConnection = undefined;
        showUnityBuild(await desktop.startUnityPrefabBuild(structuredClone(project), unityEndpoint));
        await pollUnityBuild();
      } else if (action === 'status' && unityBuild) {
        const current = unityBuild;
        try { showUnityBuild(await desktop.getUnityPrefabBuild(current.requestId)); }
        catch (error) { showUnityBuild({ ...current, state: 'unknown', stage: 'unknown', message: '같은 요청의 결과를 아직 확인할 수 없습니다.', error: error instanceof Error ? error.message : String(error) }); }
        await pollUnityBuild();
      } else {
        if (!unresolvedUnityBuild()) unityBuild = undefined;
        unityConnection = await (action === 'prepare' ? desktop.prepareUnityIntegration(unityEndpoint) : desktop.getUnityStatus(unityEndpoint));
        unityStage = undefined;
        notify(unityConnection.message, ['disconnected', 'mismatch', 'error'].includes(unityConnection.state));
        if (unityConnection.requestId) {
          const requestId = unityConnection.requestId;
          try { showUnityBuild(await desktop.getUnityPrefabBuild(requestId)); }
          catch (error) { showUnityBuild({ requestId, state: 'unknown', stage: 'unknown', projectPath: unityConnection.projectPath, message: '이전에 시작한 Unity 생성 요청의 결과를 확인해 주세요.', error: error instanceof Error ? error.message : String(error) }); }
          await pollUnityBuild();
        }
      }
    } catch (error) {
      unityConnection = { state: 'error', endpoint: unityEndpoint, projectPath: projectPath || undefined, message: error instanceof Error ? error.message : String(error) };
      throw error;
    } finally { unityWorking = false; unityStage = undefined; }
  }, action === 'prepare' ? 'Unity 스크립트를 준비하고 컴파일을 기다립니다…' : 'Unity 연결을 확인합니다…');
}
function bindingCard(binding: AssetBinding) {
  const { role, id } = binding;
  const info = roles.find(item => item.role === role)!;
  const options = assets.map(asset => `<option value="${escape(asset.guid)}" ${binding.prefabGuid === asset.guid ? 'selected' : ''}>${escape(asset.path.replace(/^Assets\//, ''))}</option>`).join('');
  const stale = !assets.some(a => a.guid === binding.prefabGuid) ? `<option value="${escape(binding.prefabGuid)}" selected>${escape(binding.prefabPath)} · 다시 연결 필요</option>` : '';
  const placementNote = role === 'light'
    ? '벽등·문 위 조명·천장 조명은 원본 프리팹의 광원과 발광 머티리얼 설정을 사용합니다. 벽 부착물은 부착점의 +Z를 방 안쪽으로 맞추세요.'
    : role === 'floor'
    ? `기본 두께는 셀 간격의 12% (${Number((project.map.cellSize * FLOOR_THICKNESS_RATIO).toFixed(4))}m)이며 두께 배율 Y를 곱합니다. Unity에서 윗면을 셀 높이에 맞춥니다. X/Z는 원본에 적용할 절대 배율입니다.`
    : role === 'door'
    ? '새 연결문의 기본 규격은 가로 4m × 높이 3m입니다. 이 규격으로 만든 문 프리팹은 배율 X/Y/Z = 1로 등록하세요. 여러 셀에 걸친 문은 가로를 개구부 폭에 맞추며, 높이와 두께는 등록 배율을 사용합니다.'
    : (role === 'stair' || role === 'slope')
      ? '프리팹 아랫면의 중심을 셀 바닥에 맞춥니다. Y 배율은 지정한 오름폭으로 계산하며 X/Z는 원본에 적용할 절대 배율입니다.'
      : 'Unity에서 아랫면을 셀 높이에 자동으로 맞춥니다. 배율은 원본에 적용할 절대 배율입니다.';
  return `<article class="asset-card" data-asset-card="${id}"><div class="asset-top"><span class="asset-icon">${info.symbol}</span><h3 title="${escape(binding.label)}">${info.label} · ${escape(binding.label)}</h3><button class="quiet danger" data-action="remove-binding" data-id="${id}" ${disabled()}>삭제</button></div>
    <select data-binding="${id}" aria-label="${escape(binding.label)} 프리팹" ${disabled()}>${stale}${options}</select>
    ${role === 'light' ? `<label class="field"><span>조명 위치</span><select ${NATIVE} data-light-anchor="${id}" ${disabled()}><option value="" ${!binding.lightAnchor ? 'selected' : ''}>공용 · 기존 프리팹</option><option value="ceiling" ${binding.lightAnchor === 'ceiling' ? 'selected' : ''}>천장용 조명</option><option value="wall" ${binding.lightAnchor === 'wall' ? 'selected' : ''}>벽용 조명</option></select>${seg([['', '공용'], ['ceiling', '천장'], ['wall', '벽']], binding.lightAnchor ?? '', busy, { label: '조명 사용 위치' })}</label>` : ''}
    ${renderPropLibraryFields(binding,busy)}${renderWallMountFields(binding,busy)}<details><summary>크기 · 기준점</summary><label class="field"><span>이름</span><input data-binding-label="${id}" maxlength="80" value="${escape(binding.label)}" ${disabled()}></label><p class="subtle">${info.note}. 셀 간격 ${project.map.cellSize}m. ${placementNote} Y 오프셋으로 배치 높이를 추가 조정합니다.</p>
    <div class="transform-fields">${(['scale', 'offset'] as const).map(group => (['x', 'y', 'z'] as const).map(axis => `<label>${group==='scale'&&axis==='y'&&role==='floor'?'두께 배율 Y':(role==='stair'||role==='slope')&&group==='scale'&&axis==='y'?'Y 배율 (자동)':`${group === 'scale' ? '배율' : '오프셋'} ${axis.toUpperCase()}`}<input type="number" step="0.1" data-transform="${id}:${group}:${axis}" value="${binding[group][axis]}" ${busy || ((role==='stair'||role==='slope')&&group==='scale'&&axis==='y')?'disabled':''}></label>`).join('')).join('')}<label class="wide">Y 회전 (도)<input type="number" step="90" data-rotation="${id}" value="${binding.rotationY}" ${disabled()}></label>${(role==='stair'||role==='slope')?`<label class="wide">원본 계단 오름폭 (Y 배율 1, m)<input data-stair-rise="${id}" type="number" min="0.001" max="1000" step="0.1" value="${binding.stairNativeRise??1}" ${disabled()}></label><p class="caption wide">원본 높이를 입력하면 각 계단의 Y 배율을 자동 계산합니다.</p>`:''}</div></details></article>`;
}
function renderBatchScale() {
  const count = project.bindings.filter(binding => matchesScaleScope(binding.role, bulkScope)).length;
  return `<details class="feature-group" open><summary>배율 일괄 조정<span>${count}개</span></summary>
    <label class="field"><span>종류</span><select id="bulkScaleScope" ${disabled()}><option value="tiles" ${bulkScope === 'tiles' ? 'selected' : ''}>건축 타일 전체</option><option value="all" ${bulkScope === 'all' ? 'selected' : ''}>모든 에셋</option>${roles.map(r => `<option value="${r.role}" ${bulkScope === r.role ? 'selected' : ''}>${r.label}</option>`).join('')}</select></label>
    <label class="field"><span>방식</span><select id="bulkScaleMode" ${NATIVE} ${disabled()}><option value="set" ${bulkMode === 'set' ? 'selected' : ''}>입력한 배율로 맞추기</option><option value="multiply" ${bulkMode === 'multiply' ? 'selected' : ''}>현재 배율에 곱하기</option></select>${seg([['set', '맞추기'], ['multiply', '곱하기']], bulkMode, busy, { label: '배율 방식' })}</label>
    <div class="transform-fields">${(['x','y','z'] as const).map(axis => `<label>배율 ${axis.toUpperCase()}<input type="number" data-bulk-axis="${axis}" value="${bulkAxes[axis]}" min="0.001" max="10000" step="0.1" placeholder="유지" ${disabled()}></label>`).join('')}</div>
    <button data-action="bulk-scale" class="secondary full" ${!count || busy ? 'disabled' : ''}>${count}개 에셋에 적용</button>
    <button data-action="fit-cell-scale" class="full" ${!count || busy ? 'disabled' : ''}>1m 에셋 X/Z → ${project.map.cellSize}m 셀 맞춤</button>
    <details class="advanced"><summary>도움말</summary><p class="caption">빈 축은 유지합니다. 셀 맞춤은 원본 가로·깊이가 1m인 에셋 기준이며 Y를 유지합니다. 바닥·천장 Y는 두께 배율, 계단과 높이 맞춤 구조물의 Y는 자동 계산됩니다. 공유 에셋 설정이므로 잠긴 셀에도 적용됩니다. 되돌리기로 복원할 수 있습니다.</p></details></details>`;
}
function renderFurnishing() {
  const chosen = project.bindings.filter(binding => !binding.wallMount && (binding.role === 'prop' && furnishProps || binding.role === 'decoration' && furnishDecorations));
  const measured = chosen.filter(binding => binding.prop?.size).length;
  const d = project.settings.designer ?? DEFAULT_DESIGNER;
  const layout = project.settings.designer?.propLayout ?? 'legacy';
  const report = furnishingResult?.map === project.map ? furnishingResult.result : undefined;
  const rearranged = report && 'movedProps' in report ? report as ReturnType<typeof rearrangeMapProps> : undefined;
  return `<details class="feature-group" open><summary>소품·장식 채우기</summary>
    <div class="ui-chips"><label><input type="checkbox" data-furnish-control="props" ${furnishProps ? 'checked' : ''} ${disabled()}><span>소품</span></label><label><input type="checkbox" data-furnish-control="decorations" ${furnishDecorations ? 'checked' : ''} ${disabled()}><span>장식</span></label></div>
    <label class="field"><span>배치 방식</span><select ${NATIVE} data-furnish-control="layout" ${disabled()}><option value="grouped" ${layout === 'grouped' ? 'selected' : ''}>구역별 묶음 구성</option><option value="balanced" ${layout === 'balanced' ? 'selected' : ''}>자동 균형 구성</option><option value="legacy" ${layout === 'legacy' ? 'selected' : ''}>기존 개수 유지 · 추가는 균형 구성</option></select>${seg([['grouped', '묶음'], ['balanced', '균형'], ['legacy', '개수 유지']], layout, busy, { label: '소품 배치 방식' })}</label>
    <p class="caption" title="크기 미확정 에셋은 제외">대상 ${chosen.length}종 · 크기 확인 ${measured}종</p>
    <button data-action="furnish-map" class="primary full" title="AI 호출 없음 · 되돌리기 가능" ${busy || !measured ? 'disabled' : ''}>현재 맵에 소품·장식 자동 배치</button>
    <label class="ui-switch furnishing-choice"><input type="checkbox" data-furnish-control="includeUnknown" ${rearrangeUnknown ? 'checked' : ''} ${disabled()}><span>출처 불명 소품도 재정리</span></label>
    <button data-action="rearrange-props" class="full" title="수동·잠금 소품은 보존" ${busy || !measured ? 'disabled' : ''}>자동 소품 재정리</button>
    ${report ? `<div data-furnish-result role="status"><p class="caption"><strong>${rearranged ? `묶음 ${rearranged.groupCount}개 · 이동 ${rearranged.movedProps}개 · 보존 ${rearranged.preservedProps}개 · 추가 ${rearranged.addedProps + rearranged.addedDecorations}개 · 제외 ${rearranged.removedProps}개${rearranged.unchanged ? ' · 변경 없음' : ''}` : report.unchanged ? '추가 배치 없음' : `소품 ${report.addedProps}개 · 장식 ${report.addedDecorations}개 추가`}</strong> · ${report.usedBindingIds.length}종 사용</p>${report.issues.length ? `<ul>${report.issues.map(issue => `<li>${escape(issue.message)}</li>`).join('')}</ul>` : ''}</div>` : ''}
    ${advanced(`${furnishProps ? `<label class="field"><span>소품 점유율 (%)</span><input type="number" data-furnish-control="coverage" min="1" max="30" step="1" value="${d.propCoverage ?? 12}" ${disabled()}></label>` : ''}
    ${furnishDecorations ? `<label class="field"><span>장식 밀도 (%)</span><input type="number" data-furnish-control="density" min="1" max="100" step="1" value="${d.decorationDensity ?? d.fixtureDensity}" ${disabled()}></label>` : ''}
    <details class="advanced"><summary>자동 배치 규칙</summary><p class="caption">지형·출입문·확정된 배치물은 유지하고 목표까지 추가합니다. 구역별 묶음 구성은 목표 점유율보다 중심 장면과 여백을 우선합니다.</p><p class="caption">미지정 임시 표시는 실측 배치로 전환합니다. 생성 당시 꺼둔 역할도 여기서 선택할 수 있습니다. 실제 크기와 통행·회피 공간을 검사하며, 공간이 부족하면 가능한 만큼 배치합니다.</p><p class="caption">재정리는 방 전체의 중심 장면·보조 공간·여백을 먼저 정하고 자동 생성한 소품과 장식을 다시 구성합니다. 수동 배치·잠금·직접 지정한 소품은 보존합니다. 출처 불명 소품은 위 항목을 켠 경우에만 포함합니다. 다음 생성의 배치 방식은 바꾸지 않습니다.</p></details>`)}
  </details>`;
}
function deletionTargets() {
  return project.bindings.filter(binding => bulkDeleteScope === 'all'
    || (bulkDeleteScope === 'props' ? ['prop', 'decoration', 'vegetation'].includes(binding.role) : binding.role === bulkDeleteScope));
}
function deletionScopeLabel() {
  return bulkDeleteScope === 'all' ? '모든 에셋' : bulkDeleteScope === 'props' ? '소품·장식·식생' : roles.find(item => item.role === bulkDeleteScope)!.label;
}
function renderBulkAssetDeletion() {
  const count = deletionTargets().length;
  return `<section class="asset-adder asset-deletion" aria-label="에셋 일괄 삭제"><h3>에셋 일괄 삭제</h3>
    <label class="field"><span>종류</span><select id="bulkDeleteScope" ${disabled()}><option value="all" ${bulkDeleteScope === 'all' ? 'selected' : ''}>모든 에셋</option><option value="props" ${bulkDeleteScope === 'props' ? 'selected' : ''}>소품·장식·식생 전체</option>${roles.map(item => `<option value="${item.role}" ${bulkDeleteScope === item.role ? 'selected' : ''}>${item.label}</option>`).join('')}</select></label>
    <button class="danger full" data-action="bulk-delete-bindings" ${busy || !count ? 'disabled' : ''}>${deletionScopeLabel()} ${count}개 일괄 삭제…</button>
    <p class="caption">연결된 소품 배치도 삭제 · 지형과 Unity 원본은 유지</p></section>`;
}
function renderAssets() {
  return `<div class="panel-heading"><h2>등록한 에셋</h2><span class="step-num" data-registered-asset-count="${project.bindings.length}">${project.bindings.length}개</span></div><button class="full" data-action="scan" title="폴더 연결은 선택용 목록만 읽습니다" ${disabled()}>＋ Unity 프로젝트 연결</button>
    <p class="asset-project" data-project-prefab-count="${assets.length}" title="${escape(projectPath)}">${projectPath ? `<span class="ui-status is-ok">연결됨</span> ${escape(projectPath.split(/[\\/]/).pop())} · 프리팹 ${assets.length}개<button type="button" class="fx-ghost fx-ghost-sm" data-action="disconnect-project" title="연결 해제" aria-label="Unity 프로젝트 연결 해제" ${busy || unresolvedUnityBuild() ? 'disabled' : ''}><span class="fx-ico" aria-hidden="true">✕</span>연결 해제</button>` : '<span class="ui-status">미연결</span> 아직 연결된 프로젝트 없음'}</p>
    <section class="asset-adder" aria-label="Unity 표시 프리팹 가져오기"><h3>Unity에서 가져오기</h3>
      <button class="full" data-action="import-unity-asset-catalog" title="Unity와 MCP를 켠 상태에서 사용" ${busy || !projectPath || !api?.importUnityAssetCatalog || unresolvedUnityBuild() ? 'disabled' : ''}>표시된 프리팹 가져오기</button>
      <details class="advanced"><summary>사용 방법</summary><p class="caption">Unity와 MCP를 켠 상태에서 사용합니다. 다시 가져와도 앱에서 직접 지정한 종류·배율·배치 조건은 유지합니다. 사용할 프리팹 루트의 Baekho Map Asset에서 등록 여부와 종류를 지정하세요. 바닥·벽·문·계단·소품 등 모든 종류를 함께 가져옵니다. 처음에는 내보내기 탭의 ‘고급 설정 → 스크립트 준비’를 실행하세요. 다시 가져오면 새 프리팹을 추가하고 크기·벽 연결·Unity 세트 목록을 갱신합니다. 기존 맵에 새 목록을 쓰려면 ‘자동 소품 재정리’를 실행하세요.</p><p class="caption" data-unity-prop-set-help>함께 쓸 소품은 Unity에서 여러 프리팹 선택 → Assets → Baekho → Create Prop Set From Selection으로 세트를 만드세요. 세트에 든 프리팹과 목록을 위 버튼으로 함께 가져옵니다. 세트별 위치·방향은 앱이 정합니다.</p></details>
      ${unityCatalogReport ? `<div role="status" data-unity-catalog-result><p>${escape(unityCatalogReport.summary)}</p>${unityCatalogReport.warnings.map(warning => `<p class="caption">${escape(warning)}</p>`).join('')}${unityCatalogReport.counts.length ? `<details><summary>종류별 등록 결과</summary><div class="catalog-details"><table class="catalog-counts"><thead><tr><th>종류</th><th>추가</th><th>갱신</th></tr></thead><tbody>${unityCatalogReport.counts.map(count => `<tr><td>${escape(count.label)}</td><td>${count.added}</td><td>${count.updated}</td></tr>`).join('')}</tbody></table></div></details>` : ''}${unityCatalogReport.details.length ? `<details><summary>제외 항목 ${unityCatalogReport.details.length}개</summary><ul class="catalog-details">${unityCatalogReport.details.map(item => `<li><strong>${escape(item.path)}</strong><br>${escape(item.reason)}</li>`).join('')}</ul></details>` : ''}</div>` : ''}
    </section>
    ${renderBulkAssetDeletion()}
    <div class="asset-adder"><h3>에셋 추가</h3><label class="field"><span>종류</span><select id="newAssetRole" ${disabled()}>${roles.map(r=>`<option value="${r.role}" ${r.role===newAssetRole?'selected':''}>${r.label}</option>`).join('')}</select></label><label class="field"><span>프리팹</span><select id="newAssetGuid" ${busy || !assets.length?'disabled':''}><option value="">프리팹 선택</option>${assets.map(a=>`<option value="${a.guid}" ${a.guid===newAssetGuid?'selected':''}>${escape(a.path.replace(/^Assets\//,''))}</option>`).join('')}</select></label><button data-action="add-binding" class="secondary full" title="최대 ${MAX_BINDINGS}개" ${busy || !newAssetGuid || project.bindings.length>=MAX_BINDINGS?'disabled':''}>＋ 에셋 추가</button></div>
    <div class="asset-adder"><h3>크기 JSON 가져오기</h3><label class="field"><span>종류</span><select id="propCatalogRole" ${NATIVE} ${disabled()}>${[['prop','소품'],['decoration','장식'],['vegetation','식생'],['light','조명']].map(([role,label])=>`<option value="${role}" ${propCatalogRole===role?'selected':''}>${label}</option>`).join('')}</select>${seg([['prop','소품'],['decoration','장식'],['vegetation','식생'],['light','조명']],propCatalogRole,busy,{label:'가져올 종류'})}</label><button data-action="import-prop-catalog" class="full" ${disabled()}>크기 가져오기 · 일괄 등록</button><p class="caption" data-prop-catalog-count="${importedPropCatalog?.assets.length ?? 0}">${importedPropCatalog ? `가져온 크기 ${importedPropCatalog.assets.length}개<button type="button" class="fx-ghost" data-action="clear-prop-catalog" ${disabled()}>지우기</button>` : ''}</p><details class="advanced"><summary>크기 JSON 만드는 방법</summary><p class="caption">크기 JSON에 포함된 프리팹만 등록하며 기존 에셋의 종류와 배율은 유지합니다. Unity의 Project 창에서 사용할 .prefab 파일만 선택하고 Assets → Baekho → Export Prop Bounds Catalog로 내보내세요. 프로젝트 미연결 시 폴더 선택 창이 열립니다. 기존 에셋은 중복 추가하지 않고 소품·장식·식생·조명의 크기와 벽 부착 정보를 갱신합니다.</p><p class="caption">등록 후 아래 자동 배치 버튼을 누르세요. 소품과 장식을 나누려면 Unity에서 종류별로 선택해 JSON을 각각 내보내고, 위 종류를 바꿔 가져오세요. 크기가 없는 소품은 공간 검증 자동 배치에서 제외합니다.</p></details></div>${renderBatchScale()}<div class="asset-counts">${roles.map(r=>`${r.label} ${project.bindings.filter(b=>b.role===r.role).length}`).join(' · ')}</div>
    ${renderFurnishing()}${designer.renderWallTools()}${project.bindings.length ? project.bindings.map(bindingCard).join('') : '<div class="select-empty"><span aria-hidden="true">▦</span><p>등록한 에셋 없음</p></div>'}`;
}
function cellRoles(_tile: Tile, x = selected?.x, row = selected?.row): AssetRole[] {
  if (x === undefined || row === undefined) return [];
  return roles.map(item => item.role).filter(role => cellHasRole(project.map, x, row, role));
}
function renderCellAssets(x:number,row:number,tile:Tile) {
  const hasProp=project.map.propInstances?.some(p=>p.cells.some(c=>c.x===x&&c.row===row));
  return cellRoles(tile).filter(role=>!(hasProp&&['prop','decoration','vegetation'].includes(role))).map(role=>{
    const override=project.map.assetOverrides.find(o=>o.x===x&&o.row===row&&o.role===role);
    const candidates=project.bindings.filter(b=>b.role===role);
    const effective=resolveBinding(project.map, project.bindings,x,row,role);
    return `<label class="field"><span>${roles.find(r=>r.role===role)!.label} 에셋</span><select data-cell-binding="${role}" ${disabled()}><option value="">자동 순환</option>${candidates.map(b=>`<option value="${b.id}" ${b.id===override?.bindingId?'selected':''}>${escape(b.label)}</option>`).join('')}</select><small>적용: ${effective?escape(effective.label):'에셋 등록 필요'}</small></label>`;
  }).join('');
}
function renderSelectedProp() {
  if(!selected)return '';
  const prop=project.map.propInstances?.find(p=>p.cells.some(c=>c.x===selected!.x&&c.row===selected!.row));
  const measured=project.bindings.filter(b=>!b.wallMount&&['prop','decoration','vegetation'].includes(b.role)&&b.prop?.size);
  const choices=measured.map(b=>`<option value="${escape(b.id)}" ${prop?.bindingId===b.id?'selected':''}>${roles.find(r=>r.role===b.role)?.label} · ${escape(b.label)} · ${escape(b.prop!.category)}</option>`).join('');
  if(prop){const binding=project.bindings.find(b=>b.id===prop.bindingId),locked=prop.cells.some(designer.isLocked);
    return `<div class="section-line"></div><h3>선택한 소품</h3><p title="${escape(prop.id)}"><strong>${escape(binding?.label??'소품')}</strong> · ${escape(prop.category)}</p><p class="caption" data-selected-prop-size title="가로 X · 높이 Y · 깊이 Z">${prop.size.x.toFixed(2)} × ${prop.size.y.toFixed(2)} × ${prop.size.z.toFixed(2)} m · ${prop.cells.length}셀<br>${roles.find(r=>r.role===(prop.role??binding?.role??'prop'))?.label??'소품'} · ${prop.blocksMovement?'통행 차단':'통행 허용'} · ${prop.anchor==='ceiling'?'천장':prop.anchor==='wall'?'벽':'바닥'}</p>
      <label class="field" title="에셋 Y 보정에 더하는 개별 회전 · 점유 영역과 통행을 다시 검사하며, 공간이 부족하면 기존 배치를 유지합니다"><span>Y 회전 (도)</span><input type="number" step="1" min="-360" max="360" data-prop-instance-yaw="${escape(prop.id)}" value="${Number(normalizePropYaw(propYaw(prop)).toFixed(3))}" ${busy||locked||!binding?.prop?.size||prop.anchor==='wall'?'disabled':''}></label>${binding ? `<p class="caption">정면 ${Number(propFrontYaw(prop, binding).toFixed(1))}°</p>` : ''}
      <label class="field" title="전체 점유 영역을 다시 검사합니다"><span>프리팹 교체</span><select data-prop-instance-binding="${escape(prop.id)}" ${busy||locked?'disabled':''}>${measured.some(b=>b.id===prop.bindingId)?'':`<option value="${escape(prop.bindingId)}" selected>${escape(binding?.label??prop.bindingId)} · 크기 확인 필요</option>`}${choices}</select></label>
      <button data-action="refit-prop-instance" data-id="${escape(prop.id)}" class="secondary full" ${busy||locked||!binding?.prop?.size?'disabled':''}>현재 프리팹 다시 맞추기</button>
      <button data-action="remove-prop-instance" data-id="${escape(prop.id)}" class="danger full" ${busy||locked?'disabled':''}>이 소품 삭제 · 바닥 유지</button>`;
  }
  if(!'.P'.includes(project.map.rows[selected.row][selected.x]))return '';
  return `<div class="section-line"></div>${project.map.rows[selected.row][selected.x]==='P'?'<p class="caption" data-selected-prop-unmeasured title="이 박스는 실제 프리팹 크기가 아닙니다. 측정된 프리팹을 선택해 배치하세요."><strong>크기 미확정 · 임시 표시</strong></p>':''}<h3>소품 직접 배치</h3><label class="field" title="크기·평탄한 바닥·천장·잠금·통행을 검사한 뒤 배치합니다"><span>측정된 프리팹</span><select data-insert-prop ${busy||designer.isLocked(selected)?'disabled':''}><option value="">소품 선택</option>${choices}</select></label>${measured.length?'':'<p class="caption">에셋 탭에서 크기 등록 필요</p>'}`;
}
function renderPropCoverage() {
  if (!project.settings.designer?.props && !project.map.propInstances?.length && !project.map.rows.some(row => row.includes('P'))) return '';
  const selection = designer.selection();
  const region = selection && selection.width * selection.height > 1 ? selection : undefined;
  const report = getPropCoverageReport(project.map, project.settings, project.bindings, region);
  const target = report.mode !== 'legacy' ? ` · 목표 ${report.targetPercent}%${report.mode === 'grouped' ? ' · 구역별 묶음' : ''}` : ' · 기존 개수 유지';
  const actual = report.actualPercent === null ? '계산 불가' : `${report.actualPercent.toFixed(1)}%`;
  return `<div class="validation" data-prop-coverage><strong>${region?'선택 영역':'현재 맵'} 소품 점유율 ${actual}${target}</strong><p class="caption" title="장식·식생 제외">${report.measurable?`소품 ${report.occupiedArea.toFixed(1)}m² / 바닥 ${report.floorArea.toFixed(1)}m²`:''}</p>${report.reasons.length?`<details class="advanced"><summary>이유 ${report.reasons.length}개</summary><ul>${report.reasons.map(reason=>`<li>${escape(reason)}</li>`).join('')}</ul></details>`:''}</div>`;
}
function renderConnectionEditor() {
  if(!selected) return '';
  const {x,row}=selected, c=connectionAt(project.map,x,row);
  return `<div class="section-line"></div><h3>연결문</h3>${c?`<p class="connection-name"><strong>${escape(c.label)}</strong></p><label class="field"><span>바깥 방향</span><select ${NATIVE} data-connection="direction" ${disabled()}>${directions.map(d=>`<option value="${d.value}" ${d.value===c.direction?'selected':''}>${d.label}</option>`).join('')}</select>${seg(directions.map(d=>[String(d.value),`${d.arrow} ${d.label.split(' ')[1]}`] as const),String(c.direction),busy,{label:'맵 바깥을 향하는 방향'})}</label><div class="pair"><label class="field"><span>문 폭 (m)</span><input data-connection="width" type="number" min="0.25" max="${maximumConnectionWidth(project.map,c)}" step="0.25" value="${c.width}" ${disabled()}></label><label class="field"><span>통과 높이 (m)</span><input data-connection="height" type="number" min="0.25" max="20" step="0.25" value="${c.height}" ${disabled()}></label></div><p class="caption">높이 ${project.map.elevations[row][x]} m · ${connectionCells(project.map,c).length}셀</p>${advanced(`<p class="caption connection-id">${escape(c.id)}</p><label class="field"><span>연결문 이름</span><input data-connection="label" maxlength="80" value="${escape(c.label)}" ${disabled()}></label><label class="field"><span>연결 종류</span><input data-connection="kind" maxlength="40" placeholder="default" title="예: default, cave, wide · 영문/숫자/_/-" value="${escape(c.kind)}" ${disabled()}></label><details class="advanced"><summary>도움말</summary><p class="caption">높이는 위의 바닥 높이로 조절합니다. 화살표 반대쪽은 방 안의 통행 셀, 바깥쪽은 빈 공간이어야 합니다. 폭을 늘리면 옆 셀까지 열고 넓은 문 프리팹 하나를 폭에 맞춥니다. 가로 방향은 오른쪽, 세로 방향은 아래쪽으로 확장됩니다.</p></details>`)}<button data-action="remove-connection" data-id="${c.id}" class="danger full" ${disabled()}>연결 해제 · 1셀 문으로</button>`:`<button data-action="add-connection" class="secondary full" title="방 외곽 셀만 연결문이 될 수 있습니다" ${busy||project.map.connections.length>=1600?'disabled':''}>＋ 이 셀을 연결문으로</button>`}`;
}
function renderConnections() {
  return `<div class="panel-heading"><h2>맵 연결문</h2><span class="step-num">${project.map.connections.length}개</span></div><button class="full" data-action="connection-select" ${disabled()}>격자에서 셀 선택</button><div class="connection-list">${project.map.connections.map(c=>`<button class="connection-entry" data-action="select-connection" data-id="${c.id}" title="셀 ${c.x}, ${c.row} · ${escape(c.kind)}" ${disabled()}><strong>${directions.find(d=>d.value===c.direction)!.arrow} ${escape(c.label)}</strong><small>폭 ${c.width} m · 높이 ${c.height} m</small></button>`).join('')||'<div class="select-empty"><span aria-hidden="true">⇥</span><p>연결문 없음</p></div>'}</div>`;
}
function renderCellInspector() {
  const cell = selected;
  const tile = cell ? project.map.rows[cell.row][cell.x] as Tile : null;
  const ramp = cell ? project.map.ramps.find(r => r.x === cell.x && r.row === cell.row) : null;
  const door = cell ? connectionAt(project.map, cell.x, cell.row) : undefined;
  return `${cell ? `<div class="selected-coords" title="셀 ${cell.x}, ${cell.row} · X ${((cell.x-(project.map.width-1)/2)*project.map.cellSize).toFixed(2)} / Y ${project.map.elevations[cell.row][cell.x].toFixed(2)} / Z ${(((project.map.height-1)/2-cell.row)*project.map.cellSize).toFixed(2)} m"><small class="selected-label">선택한 셀</small><button type="button" class="fx-x" data-action="clear-selection" title="선택 해제" aria-label="선택 해제" ${disabled()}>✕</button><strong>${tile ? tileLabels[tile] : ''}${designer.isLocked(cell) ? ' <span class="ui-status is-review">잠김</span>' : ''}</strong><span>높이 ${project.map.elevations[cell.row][cell.x]} m</span></div>
  ${door ? renderConnectionEditor() : ''}
  <label class="field"><span>셀 종류</span><select id="selectedTile" ${disabled()}>${(Object.keys(tileLabels) as Tile[]).map(t => `<option value="${t}" ${tile===t?'selected':''}>${tileLabels[t]}</option>`).join('')}</select></label>
  <label class="field"><span>바닥 높이 (m)</span><input id="selectedHeight" type="number" min="-100" max="100" step="0.25" value="${project.map.elevations[cell.row][cell.x]}" ${disabled()}></label><div class="pair"><button data-action="lower" ${disabled()}>− ${project.settings.elevationStep}m</button><button data-action="raise" ${disabled()}>＋ ${project.settings.elevationStep}m</button></div>
  ${tile === 'R' ? `<div class="section-line"></div><label class="field"><span>계단 방향</span><select id="rampDirection" ${NATIVE} ${disabled()}><option value="0" ${ramp?.direction===0?'selected':''}>↑ 북쪽 / +Z</option><option value="90" ${ramp?.direction===90?'selected':''}>→ 동쪽 / +X</option><option value="180" ${ramp?.direction===180?'selected':''}>↓ 남쪽 / −Z</option><option value="270" ${ramp?.direction===270?'selected':''}>← 서쪽 / −X</option></select>${seg(directions.map(d=>[String(d.value),`${d.arrow} ${d.label.split(' ')[1]}`] as const),String(ramp?.direction ?? 0),busy,{label:'계단 오르는 방향'})}</label><p class="caption" title="양끝만 통행 연결로 인정합니다">${project.map.elevations[cell.row][cell.x]} m → ${(project.map.elevations[cell.row][cell.x]+(ramp?.rise ?? project.settings.elevationStep))} m</p>${advanced(`<label class="field"><span>계단 오름폭 (m)</span><input id="rampRise" type="number" min="0.25" max="10" step="0.25" value="${ramp?.rise ?? project.settings.elevationStep}" ${disabled()}></label>`)}` : ''}` : '<div class="select-empty"><span aria-hidden="true">◇</span><p>맵에서 셀 선택</p></div>'}
  ${renderSelectedProp()}${designer.renderCellExtras()}${door ? '' : renderConnectionEditor()}${cell&&tile&&cellRoles(tile,cell.x,cell.row).length?`<div class="section-line"></div><h3>이 셀의 에셋</h3>${renderCellAssets(cell.x,cell.row,tile)}`:''}
  <div class="section-line"></div><h3>높이 브러시</h3><div class="pair forge-brush"><label class="field"><span>높이 (m)</span><input id="brushHeight" type="number" min="-100" max="100" step="0.25" value="${brushHeight}" ${disabled()}></label><button data-action="height-brush" title="배치 편집에서 드래그해 여러 셀을 칠합니다" class="full ${editMode==='height'?'secondary':''}" ${disabled()}>높이 칠하기</button></div>
  <button data-action="assets-tab" class="full">에셋 ${project.bindings.length}개 →</button>
  ${advanced(`<label class="field"><span>현재 맵 셀 간격 (m)</span><input id="currentCellSize" title="지금 열린 맵의 크기(m)가 바로 바뀝니다 · 새 생성은 왼쪽 ‘새 맵 셀 간격’" type="number" min="0.25" max="10" step="0.25" value="${project.map.cellSize}" ${disabled()}></label>`)}`;
}
function replaceTile(x: number, row: number, tile: Tile) {
  if(project.map.propInstances?.some(p=>p.cells.some(c=>c.x===x&&c.row===row)))throw new Error('소품의 일부 셀을 바꿀 수 없습니다. 선택한 소품을 교체하거나 삭제하세요.');
  if (designer.isLocked({x,row})) { notify('잠긴 셀은 수정하지 않습니다.', true); return; }
  const opening = connectionAt(project.map,x,row);
  if (opening && opening.width > project.map.cellSize && tile !== 'D') { notify('넓은 연결문은 폭을 줄이거나 연결을 해제한 뒤 타일을 바꾸세요.', true); return; }
  const text = project.map.rows[row];
  project.map.rows[row] = text.slice(0,x) + tile + text.slice(x+1);
  if(tile!=='D') project.map.connections=project.map.connections.filter(c=>c.x!==x||c.row!==row);
  project.map.ramps = project.map.ramps.filter(r => r.x !== x || r.row !== row);
  if (tile === 'R') project.map.ramps.push({x,row,direction:0,rise:project.settings.elevationStep});
  project.map.bridges = (project.map.bridges ?? []).filter(b => b.x !== x || b.row !== row);
  if (tile === 'B') project.map.bridges.push({x,row,direction:0});
  if (tile !== '#') project.map.wallHeights = (project.map.wallHeights ?? []).filter(c => c.x !== x || c.row !== row);
  if (tile === '#') project.map.ceilings = (project.map.ceilings ?? []).filter(c => c.x !== x || c.row !== row);
  if (tile === '_') project.map.elevations[row][x] = 0;
  project.map.assetOverrides=project.map.assetOverrides.filter(o=>o.x!==x||o.row!==row||cellRoles(tile,x,row).includes(o.role));
}
function setSelectedHeight(value: number) {
  if (!selected) return;
  if (designer.isLocked(selected)) { notify('높이를 바꾸려면 셀 잠금을 해제하세요.', true); render(); return; }
  if (!Number.isFinite(value) || value < -100 || value > 100) { notify('높이는 −100~100m로 입력해 주세요.', true); render(); return; }
  const port = connectionAt(project.map, selected.x, selected.row);
  const targets = port ? connectionCells(project.map, port) : [selected];
  if (targets.some(designer.isLocked)) { notify('연결문에 잠긴 셀이 있습니다. 먼저 잠금을 해제하세요.', true); return; }
  editMap(()=>{for (const cell of targets) project.map.elevations[cell.row][cell.x] = value;});
}
type CreateTab = 'basic' | 'structure' | 'props' | 'game' | 'advanced';
// Collapsible side panels (session only) and the 만들기 option search.
let leftCollapsed = false, rightCollapsed = false, optionQuery = '';
const OPTION_ROWS = '.field, .feature-toggle, .ui-switch, .ui-chips > label, .tool-buttons > label, .forge-sample > button';
const OPTION_GROUPS = '.forge-create-panel, .forge-group, .concept-controls, .pair, .chip-grid, .ui-chips, .toggle-extra, .tool-buttons, .forge-wall-options, .ui-advanced-body, details, section';
const normalizeSearch = (text: string) => text.toLowerCase().replace(/\s+/g, '');
function applyOptionSearch(query: string) {
  const panel = document.querySelector<HTMLElement>('.forge-create:not(.is-collapsed)');
  if (!panel) return;
  const q = normalizeSearch(query), active = q.length > 0;
  panel.classList.toggle('is-searching', active);
  panel.querySelectorAll('.search-hit, .search-miss').forEach(element => element.classList.remove('search-hit', 'search-miss'));
  panel.querySelector<HTMLElement>('[data-search-clear]')?.toggleAttribute('hidden', !active);
  const empty = panel.querySelector<HTMLElement>('.forge-search-empty');
  if (!active) { if (empty) empty.hidden = true; return; }
  const textOf = (element: Element) => normalizeSearch(`${element.textContent ?? ''} ${(element as HTMLElement).title ?? ''} ${Array.from(element.querySelectorAll<HTMLElement>('[title]')).map(item => item.title).join(' ')}`);
  const wholeMatch = (element: Element) => {
    const panelLabel = element.closest<HTMLElement>('[data-tab-label]')?.dataset.tabLabel ?? '', groupTitle = element.closest('.forge-group')?.querySelector('.forge-group-title')?.textContent ?? '';
    return normalizeSearch(panelLabel).includes(q) || normalizeSearch(groupTitle.replace(/\d+\/\d+$/, '')).includes(q);
  };
  let hits = 0;
  panel.querySelectorAll<HTMLElement>(`.forge-create-panel :is(${OPTION_ROWS})`).forEach(row => {
    const hit = wholeMatch(row) || textOf(row).includes(q);
    row.classList.add(hit ? 'search-hit' : 'search-miss');
  });
  // A match inside switched-off wall options: surface the switch so the option can be turned on.
  panel.querySelectorAll<HTMLElement>('.forge-wall-options[hidden]').forEach(options => { if (options.querySelector('.search-hit')) options.parentElement?.querySelector('.forge-switch')?.classList.replace('search-miss', 'search-hit'); });
  panel.querySelectorAll<HTMLElement>(OPTION_GROUPS).forEach(group => { if (!group.matches(OPTION_ROWS) && !group.querySelector('.search-hit')) group.classList.add('search-miss'); });
  // A match inside a closed 고급 설정: open it so the matching field is visible.
  panel.querySelectorAll<HTMLDetailsElement>('.forge-create-panel details').forEach(detail => { if (detail.querySelector('.search-hit')) detail.open = true; });
  panel.querySelectorAll<HTMLElement>('.forge-create-panel .search-hit').forEach(row => { if (!row.closest('[hidden]:not(.forge-create-panel)')) hits++; });
  if (empty) empty.hidden = hits > 0;
}
function clearOptionSearch(focus = false) {
  optionQuery = '';
  const input = document.querySelector<HTMLInputElement>('#optionSearch');
  if (input) { input.value = ''; if (focus) input.focus(); }
  applyOptionSearch('');
}
function renderRightRail(errorCount: number) {
  const items: [typeof rightTab, string][] = [['cell', '선택'], ['connections', '연결문'], ['design', '배치'], ['assets', '에셋'], ['export', '내보내기']];
  return `<div class="forge-mini-rail" aria-label="다듬기·내보내기 (접힘)"><button type="button" class="forge-rail-toggle" data-panel-toggle="right" aria-expanded="false" title="오른쪽 패널 펼치기" aria-label="오른쪽 패널 펼치기"><span class="fx-ico" aria-hidden="true">‹</span><span>펼치기</span></button>${items.map(([id, label]) => `<button type="button" class="forge-rail-item ${rightTab === id ? 'selected' : ''}" data-expand-right="${id}" title="${label} 열기">${label}${id === 'export' && errorCount ? `<em class="forge-badge is-warn" aria-label="확인 필요 ${errorCount}개">${errorCount}</em>` : ''}</button>`).join('')}</div>`;
}

// Left panel "만들기": generation conditions split into tabs; the generate dock below stays pinned for every tab.
let createTab: CreateTab = 'basic';
const createScroll = new Map<CreateTab, number>();
function createSummary() {
  const s = project.settings, counts = designer.featureCounts(), preset = s.sizeMode === 'preset' && s.roomPreset ? ROOM_PRESETS[s.roomPreset] : undefined;
  return [preset ? preset.label : `${s.width}×${s.height}셀`, counts.purpose && counts.purpose !== preset?.label ? counts.purpose : '', counts.structure ? `구조 ${counts.structure}` : '', counts.props ? `소품 ${counts.props}` : '', counts.game ? `게임 ${counts.game}` : ''].filter(Boolean).join(' · ');
}
function renderCreatePanel(displayImage: string | undefined) {
  const s = project.settings, map = project.map, counts = designer.featureCounts();
  const tabs: [CreateTab, string, number][] = [['basic', '기본', 0], ['structure', '구조', counts.structure], ['props', '소품·조명', counts.props + (counts.wallMounts ? 1 : 0)], ['game', '게임 요소', counts.game], ['advanced', '고급', 0]];
  if (leftCollapsed) {
    const short: Record<CreateTab, string> = { basic: '기본', structure: '구조', props: '소품', game: '게임', advanced: '고급' };
    return `<aside class="left-panel forge-create is-collapsed" aria-label="만들기 (접힘)"><div class="forge-mini-rail"><button type="button" class="forge-rail-toggle" data-panel-toggle="left" aria-expanded="false" title="만들기 패널 펼치기" aria-label="만들기 패널 펼치기"><span class="fx-ico" aria-hidden="true">›</span><span>펼치기</span></button>${tabs.map(([id, label, count]) => `<button type="button" class="forge-rail-item ${createTab === id ? 'selected' : ''}" data-expand-create="${id}" title="${label} 열기">${short[id]}${count ? `<em class="forge-badge">${count}</em>` : ''}</button>`).join('')}<span class="spacer"></span>${busy && !unityWorking && taskCancelable ? '<button type="button" data-action="cancel" class="forge-rail-cancel" title="요청 취소" aria-label="요청 취소"><span class="fx-ico" aria-hidden="true">✕</span><span>취소</span></button>' : ''}<button class="primary forge-rail-generate" data-action="generate" title="맵 만들기${codex.state === 'ready' ? '' : ' · Codex 연결 필요'}" aria-label="맵 만들기" ${disabled()}>${busy ? '<span class="spinner"></span>' : '✦'}<span>만들기</span></button></div></aside>`;
  }
  const panel = (id: CreateTab, body: string) => `<section class="forge-create-panel" role="tabpanel" id="create-panel-${id}" aria-labelledby="create-tab-${id}" data-create-panel="${id}" data-tab-label="${tabs.find(([tab]) => tab === id)![1]}" ${createTab === id ? '' : 'hidden'}>${body}</section>`;
  const heading = (text: string) => `<h3 class="forge-group-title">${text}</h3>`;
  // Visible: choices as chips / segmented buttons. Typed numbers (size, spacing, heights) sit in each tab's 고급 설정.
  const connectionChoices = ['1', '2', '3', '4'].map(n => [n, `${n}개`] as const);
  const method = s.generationMethod === 'direct' ? 'direct' : 'image';
  const methodField = `<section class="forge-group">${heading('생성 방식')}<label class="field" title="${method === 'direct' ? '이미지 생성·분석 없이 바로 맵을 만듭니다. 모델과 추론 설정은 그대로 사용합니다.' : 'AI 설계도를 만들고 이미지에서 지형과 연결을 분석합니다.'}"><span>방식</span><select ${NATIVE} id="generationMethod" ${disabled()}><option value="image" ${method === 'image' ? 'selected' : ''}>이미지 기반 · 설계도에서 맵 생성</option><option value="direct" ${method === 'direct' ? 'selected' : ''}>빠른 생성 · 구조 직접 설계</option></select>${seg([['image', '설계도 기반'], ['direct', '빠른 생성']], method, busy, { label: '맵 생성 방식' })}</label></section>`;
  const basic = `${methodField}${renderConceptControls(s, busy)}
    <section class="forge-group">${heading('방')}${renderGenerationControls(s, busy, ['roomSize'])}${designer.renderGeneration('purpose')}</section>
    <section class="forge-group">${heading('연결문')}<div class="field"><span>개수</span>${seg(connectionChoices, String(s.connectionCount), busy, { target: '#connectionCount', label: '연결문 수' })}</div></section>
    ${advanced(`<div class="toggle-extra"><p class="ui-advanced-label">크기</p><div class="pair"><label class="field"><span>가로 (셀)</span><input id="width" type="number" min="8" max="40" value="${s.width}" ${disabled()}></label><label class="field"><span>세로 (셀)</span><input id="height" type="number" min="8" max="40" value="${s.height}" ${disabled()}></label></div>
      <div class="pair"><label class="field" title="다음 생성에 적용 · 현재 맵은 유지"><span>셀 간격 (m)</span><input id="cellSize" type="number" min="0.25" max="10" step="0.25" value="${s.cellSize}" ${disabled()}></label>${designer.renderGeneration('wallHeight')}</div></div>
      <div class="toggle-extra"><p class="ui-advanced-label">연결문</p><label class="field" title="실제 배치는 오른쪽 연결문 탭에서 추가·삭제"><span>연결문 수</span><input id="connectionCount" type="number" min="1" max="16" value="${s.connectionCount}" ${disabled()}></label>${renderConnectionSizeControls(s, busy)}</div>`)}`;
  const structure = designer.renderGeneration('structure', `<div class="toggle-extra"><p class="ui-advanced-label">높이</p><div class="pair"><label class="field"><span>기본 고저차 (m)</span><input id="elevationStep" type="number" min="0.25" max="10" step="0.25" value="${s.elevationStep}" ${disabled()}></label><label class="field" title="현재 맵에도 바로 적용됩니다"><span>걸어넘을 단차 (m)</span><input id="maxStepHeight" type="number" min="0.05" max="1" step="0.05" value="${map.maxStepHeight}" ${disabled()}></label></div></div>`);
  const advancedTab = `<section class="forge-group">${heading('레벨디자인')}${renderGenerationControls(s, busy, ['levelDesign'])}</section>
    <section class="forge-group forge-sample">${heading('샘플')}<button data-action="demo" class="full" title="Codex 없이 편집·내보내기를 확인" ${disabled()}>샘플 맵 불러오기</button></section>
    ${advanced(`${renderGenerationControls(s, busy, ['theme', 'seed'])}<label class="field" title="${useClaude() ? '컨셉·분석·구조 설계는 Claude Code가 담당하므로 이 모델은 이미지 생성에만 쓰입니다. Claude 모델은 상단 연결 버튼에서 설정합니다.' : '비워 두면 Codex 기본 모델 · 이미지 생성은 Codex 내장 도구'}"><span>Codex 모델</span><input id="codexModel" list="codex-models" maxlength="100" placeholder="기본 모델" value="${escape(s.codexModel)}" ${disabled()}><datalist id="codex-models">${codexModelOptions()}</datalist></label>`)}`;
  return `<aside class="left-panel forge-create" aria-label="만들기">
    <h2 class="forge-create-title">만들기</h2><div class="forge-search" role="search"><input id="optionSearch" type="search" placeholder="옵션 검색" aria-label="모든 탭의 생성 옵션 검색" autocomplete="off" spellcheck="false" value="${escape(optionQuery)}"><button type="button" class="forge-search-clear" data-search-clear title="검색 지우기" aria-label="검색 지우기" ${optionQuery ? '' : 'hidden'}>✕</button></div>
    <div class="forge-create-tabs" role="tablist" aria-label="생성 조건" aria-orientation="horizontal">${tabs.map(([id, label, count]) => `<button type="button" role="tab" id="create-tab-${id}" data-create-tab="${id}" aria-controls="create-panel-${id}" aria-selected="${createTab === id}" tabindex="${createTab === id ? 0 : -1}" class="${createTab === id ? 'selected' : ''}"><span>${label}</span>${count ? `<em class="forge-badge" aria-label="켜짐 ${count}개">${count}</em>` : ''}</button>`).join('')}</div>
    <div class="forge-create-body">
      <p class="forge-search-empty" role="status" hidden>결과 없음</p>
      ${panel('basic', basic)}${panel('structure', structure)}${panel('props', designer.renderGeneration('props'))}${panel('game', designer.renderGeneration('game', renderGenerationControls(s, busy, ['character'])))}${panel('advanced', advancedTab)}
    </div>
    <div class="left-actions forge-generate-dock">
      <button class="primary full forge-generate" data-action="generate" title="${engineSummary()} · 사용 한도 차감" ${disabled()}>${busy ? '<span class="spinner"></span>' : '✦ '}맵 만들기</button>
      <p class="generation-state codex-hint" data-codex-hint ${aiReadyAll() ? 'hidden' : ''}>${aiMissingLabel()}</p>
      ${busy && !unityWorking && taskCancelable ? '<button data-action="cancel" class="full forge-cancel" title="진행 중인 AI 요청을 멈춥니다">요청 취소</button>' : ''}
      <div id="generation-timings">${generationMonitor.render()}</div>
      <div class="variant-create"><div class="variant-row">${seg(['2', '3', '4', '6'].map(n => [n, n] as const), String(variantCount), busy, { target: '#variantCount', label: '한 번에 비교할 맵 후보 수' })}<button class="secondary" data-action="generate-variants" title="${conceptMode(s)==='ai'?(s.generationMethod==='direct'?'후보마다 다른 컨셉 · 구조 직접 설계':'후보마다 다른 컨셉'):'같은 컨셉 · 다른 배치'} · 현재 맵은 유지" ${disabled()}>✦ 후보 ${variantCount}개 만들기</button></div></div>
      ${advanced(`<label class="field"><span>후보 수</span><select id="variantCount" aria-label="한 번에 비교할 맵 후보 수" ${disabled()}>${[2,3,4,5,6,7,8].map(count => `<option value="${count}" ${variantCount === count ? 'selected' : ''}>후보 ${count}개</option>`).join('')}</select></label><div class="tool-buttons forge-steps"><button data-action="generate-image" ${disabled()}>설계도만 만들기</button><button data-action="extract" ${busy || !displayImage ? 'disabled' : ''}>설계도 → 배치</button></div>`)}
    </div>
  </aside>`;
}
function selectCreateTab(next: CreateTab, focus = false) {
  if (optionQuery) clearOptionSearch();
  const body = document.querySelector<HTMLElement>('.forge-create-body');
  if (body) createScroll.set(createTab, body.scrollTop);
  createTab = next;
  document.querySelectorAll<HTMLButtonElement>('[data-create-tab]').forEach(tab => { const on = tab.dataset.createTab === next; tab.setAttribute('aria-selected', String(on)); tab.tabIndex = on ? 0 : -1; tab.classList.toggle('selected', on); if (on && focus) tab.focus(); });
  document.querySelectorAll<HTMLElement>('[data-create-panel]').forEach(panel => { const on = panel.dataset.createPanel === next; panel.hidden = !on; panel.classList.toggle('forge-enter', on); });
  if (body) body.scrollTop = createScroll.get(next) ?? 0;
}
// UI-only: entrance animations play on first mount and when the user switches a view/inspector tab, not on every re-render.
let uiMounted = false, renderedView: '3d' | 'grid' | 'image' | 'variants' = view, renderedSelection = '';
function render() {
  const rightTabChanged = uiMounted && renderedRightTab !== rightTab, viewChanged = uiMounted && renderedView !== view;
  renderedView = view;
  const selectionKey = selected ? `${selected.x}:${selected.row}:${designer.selection()?.width ?? 1}x${designer.selection()?.height ?? 1}` : '', selectionChanged = selectionKey !== renderedSelection;
  renderedSelection = selectionKey;
  const rightScroll = renderedRightTab === rightTab && !selectionChanged ? document.querySelector('.right-panel')?.scrollTop ?? 0 : 0;
  const createBody = document.querySelector('.forge-create-body');
  if (createBody) createScroll.set(createTab, createBody.scrollTop);
  renderedRightTab = rightTab;
  document.querySelectorAll<HTMLDetailsElement>('.left-panel details,.right-panel details').forEach(detail => detailState.set(detailKey(detail), detail.open));
  gallery.dispose();
  if (view !== '3d') { walking = false; walkState = undefined; }
  if (preview) { previewState = preview.getState(); walkState = walking ? preview.getWalkState() : undefined; preview.dispose(); preview = undefined; }
  const map = project.map;
  const displayImage = project.generationDraft?.imageDataUrl ?? project.blueprintDataUrl;
  const issues = [...validateMap(map, project.bindings), ...(project.settings.designer?.propLayout === 'grouped' ? getCompositionIssues(project.bindings, project.settings) : [])];
  const errors = issues.filter(i => i.severity === 'error');
  let exportIssue = '';
  try { buildManifest(map, project.bindings); } catch (e) { exportIssue = e instanceof Error ? e.message : String(e); }
  const walkable = map.rows.join('').replace(/[^.DRB]/g, '').length;
  const surfaceHeights = map.elevations.flatMap((row,z) => row.filter((_height,x) => map.rows[z][x] !== '_'));
  const low = Math.min(0,...surfaceHeights), high = Math.max(0,...surfaceHeights,...map.ramps.map(r => map.elevations[r.row][r.x]+r.rise));
  if (selected && (selected.x >= map.width || selected.row >= map.height)) selected = null;
  root.innerHTML = `
    <header class="topbar forge-toolbar" aria-label="맵 제작 도구 모음">
      <div class="forge-map-meta ${view === 'variants' ? 'hide' : ''}"><input class="map-name" id="mapName" aria-label="맵 이름" maxlength="80" value="${escape(map.name)}" ${disabled()}><span class="map-state-chip ${isSample ? 'is-sample' : 'is-editing'}">${isSample ? '샘플' : '편집 중'}</span><small class="num map-size" title="격자 셀 수">${map.width} × ${map.height}셀</small></div><div class="forge-history-group" role="group" aria-label="편집 기록"><button data-action="undo" class="forge-history" title="되돌리기 (Ctrl+Z)" aria-label="되돌리기" ${!history.length || busy || view === 'variants' ? 'disabled' : ''}><span class="fx-ico" aria-hidden="true">↶</span>되돌리기</button><button data-action="redo" class="forge-history" title="다시 실행 (Ctrl+Shift+Z)" aria-label="다시 실행" ${!future.length || busy || view === 'variants' ? 'disabled' : ''}><span class="fx-ico" aria-hidden="true">↷</span>다시 실행</button></div>
      <span class="forge-version pill">PREVIEW 0.8.0</span><span class="spacer"></span>
      <button data-action="codex" class="codex-status ${aiReadyAll() ? 'is-ready' : ''}" title="AI 연결 상태 (${useClaude() ? '분석 Claude Code · 이미지 Codex' : api?.getClaudeStatus ? 'Claude Code를 쓸 수 없어 분석·이미지 모두 Codex' : 'Codex'}) · 눌러서 설정" ${disabled()}><span class="status-dot" style="background:${aiReadyAll() ? '#16A34A' : '#F59E0B'}"></span>${codexLabel()}</button>
      <button data-action="open" title="프로젝트 열기" ${disabled()}>열기</button><button type="button" class="forge-export-shortcut" data-open-export title="오른쪽 내보내기 탭 열기">내보내기</button><button data-action="save" class="${dirty ? 'is-dirty' : ''}" ${busy || view === 'variants' ? 'disabled' : ''}>${dirty ? '● ' : ''}저장</button>
    </header>
    ${recoveryNote()}${!api ? '<div class="browser-note">브라우저 미리보기 · 파일·AI는 데스크톱 앱에서</div>' : ''}
    <main class="main ${view === 'variants' ? 'variants-mode' : ''} ${busy ? 'is-busy' : ''} ${leftCollapsed ? 'left-collapsed' : ''} ${rightCollapsed ? 'right-collapsed' : ''}">
      ${renderCreatePanel(displayImage)}
      <section class="workspace" aria-label="맵 작업 공간">
        <nav class="tabs" aria-label="맵 보기"><button type="button" class="forge-panel-toggle" data-panel-toggle="left" aria-expanded="${!leftCollapsed}" title="${leftCollapsed ? '만들기 패널 펼치기' : '만들기 패널 접기'}" aria-label="${leftCollapsed ? '만들기 패널 펼치기' : '만들기 패널 접기'}"><span class="fx-ico" aria-hidden="true">${leftCollapsed ? '›' : '‹'}</span>${leftCollapsed ? '펼치기' : '접기'}</button><div class="forge-view-tabs" role="group"><button class="tab ${view === '3d' ? 'active' : ''}" data-view="3d" aria-pressed="${view === '3d'}">3D 미리보기</button><button class="tab ${view === 'grid' ? 'active' : ''}" data-view="grid" aria-pressed="${view === 'grid'}">배치 편집</button><button class="tab ${view === 'image' ? 'active' : ''}" data-view="image" aria-pressed="${view === 'image'}">AI 설계도</button><button class="tab ${view === 'variants' ? 'active' : ''}" data-view="variants" aria-pressed="${view === 'variants'}">후보 비교${candidates.length ? ` · ${candidates.filter(candidate => candidate.status === 'ready').length}/${candidates.length}` : ''}</button></div><span class="spacer"></span>${view === 'variants' ? '' : `<button type="button" class="forge-panel-toggle" data-panel-toggle="right" aria-expanded="${!rightCollapsed}" title="${rightCollapsed ? '오른쪽 패널 펼치기' : '오른쪽 패널 접기'}" aria-label="${rightCollapsed ? '오른쪽 패널 펼치기' : '오른쪽 패널 접기'}">${rightCollapsed ? '펼치기' : '접기'}<span class="fx-ico" aria-hidden="true">${rightCollapsed ? '‹' : '›'}</span></button>`}</nav>
        ${view === 'variants' ? '' : designer.renderToolbar().replace(/<\/div>$/, () => `${view === '3d' ? `<button data-action="walk-toggle" class="walk-toggle ${walking ? 'selected' : ''}" aria-pressed="${walking}" title="지금 맵을 3인칭으로 걸어 봅니다. 맵은 바뀌지 않습니다." ${busy ? 'disabled' : ''}>${walking ? '걸어보기 끝' : '걸어보기'}</button>` : ''}</div>`)}<div class="viewport ${walking ? 'is-walking' : ''} ${view === 'variants' ? 'variants-viewport' : ''} ${viewChanged ? 'forge-enter' : ''}" id="viewport">${view === 'variants' ? gallery.render() : view === '3d' ? '<div class="preview-host" id="preview"></div><span class="view-badge" title="실제 에셋은 Unity에서 적용됩니다">블록아웃</span><span class="view-hint" role="note" tabindex="0" aria-label="조작 방법" title="클릭: 선택 · 드래그: 회전 · 휠: 확대 · 우클릭: 이동">?</span>' : view === 'grid' ? `<span class="view-badge">${editMode==='select'?'셀 선택':editMode==='height'?`높이 ${brushHeight} m 칠하기`:`${tileLabels[brush]} 칠하기`} · 숫자 = 높이(m)</span><div class="orientation"><strong>↑</strong>+ Z</div><div class="map-svg-wrap"><svg class="map-svg" id="map-svg" role="img" aria-label="편집 가능한 맵 격자" viewBox="0 0 ${map.width} ${map.height}" preserveAspectRatio="xMidYMid meet"></svg></div><div class="brush-toolbar" aria-label="배치 도구"><button data-edit-mode="select" class="${editMode==='select'?'selected':''}">선택</button><button data-edit-mode="height" class="${editMode==='height'?'selected':''}">높이</button>${(Object.keys(tileLabels) as Tile[]).map(tile => `<button class="${editMode==='paint' && tile === brush ? 'selected' : ''}" data-brush="${tile}" title="${tileLabels[tile]}" ${disabled()}>${tileLabels[tile]}</button>`).join('')}</div>` : displayImage ? `<img class="blueprint" src="${escape(displayImage)}" alt="AI가 생성한 고저차 있는 입체 맵 설계도">${project.generationDraft ? `<span class="view-badge forge-draft-badge">초안<button type="button" class="fx-ghost" data-action="clear-draft" title="저장된 설계도 초안만 지웁니다 · 되돌리기 가능" ${disabled()}>지우기</button></span>` : ''}` : `<div class="empty-image"><span class="empty-symbol" aria-hidden="true">▧</span><strong>설계도 없음</strong><button class="primary" data-focus-target="[data-action=generate]" ${disabled()}>맵 만들기로 이동</button></div>`}</div>
        ${view === 'variants' ? '' : `<div class="concept-results" aria-live="polite">${renderConceptResult(project.concept,'이 맵에 사용한 컨셉','map')}${attemptConcept ? renderConceptResult(attemptConcept,'이번 생성에 선택한 컨셉','attempt') : renderConceptResult(project.generationDraft?.concept,'설계도 초안에 사용한 컨셉','draft')}</div>`}
        <div class="legend ${view === 'variants' ? 'hide' : ''}">${(['.', '#', 'D', 'P', 'R', 'B'] as Tile[]).map(tile => `<span><i style="background:${colors[tile]}"></i>${tileLabels[tile]}</span>`).join('')}<span><i style="background:#bd9878"></i>장식</span><span><i style="background:#76a86f"></i>식생</span></div>
        <div class="metrics ${view === 'variants' ? 'hide' : ''}"><div class="metric"><span>맵 크기</span><strong class="num">${map.width * map.cellSize} × ${map.height * map.cellSize}<small> m</small></strong></div><div class="metric"><span>높이 범위</span><strong class="num">${low} ~ ${high}<small> m</small></strong></div><div class="metric"><span>통행 면적</span><strong class="num">${(walkable*map.cellSize*map.cellSize).toFixed(1)}<small> m²</small></strong></div></div>
        <div class="bottom-note ${view === 'variants' ? 'hide' : ''}"><span>계단 ${map.ramps.length}개 · 연결문 ${map.connections.length}개</span>${candidateUndoable() ? `<span class="forge-applied" data-applied-candidate="${escape(appliedCandidate!.id)}"><span class="ui-status is-review">${escape(appliedCandidate!.label)} 사용 중</span><button type="button" class="fx-ghost" data-action="unapply-candidate">사용 취소</button></span>` : ''}</div>
      </section>
      <aside class="right-panel ${rightCollapsed ? 'is-collapsed' : ''} ${view === 'variants' ? 'hide' : ''} ${rightTabChanged ? 'forge-enter' : ''}" aria-label="속성">${rightCollapsed ? renderRightRail(errors.length) : `<nav class="inspector-tabs" role="tablist" aria-label="다듬기·내보내기">${([['cell','선택'],['connections','연결문'],['design','배치'],['assets','에셋'],['export','내보내기']] as const).map(([id,label]) => `<button type="button" role="tab" data-right-tab="${id}" class="${rightTab===id?'selected':''}" aria-selected="${rightTab===id}">${label}</button>`).join('')}</nav>${rightTab==='cell' ? renderCellInspector() : rightTab==='connections' ? renderConnections() : rightTab==='design' ? designer.renderInspector() : rightTab==='export' ? renderUnityExport(exportIssue) : renderAssets()}
        ${wallGenerationReport?.map === map ? `<div class="validation" data-wall-generation-result><strong>벽 부착물 ${wallGenerationReport.count}개${wallGenerationReport.temporary ? ` · 임시 ${wallGenerationReport.temporary}개` : ''}</strong>${wallGenerationReport.issues.length ? `<ul>${wallGenerationReport.issues.map(issue => `<li>${escape(issue.message)}</li>`).join('')}</ul>` : `<p class="caption">${wallGenerationReport.count ? '<span class="ui-status is-ok">검사 완료</span>' : '벽용 에셋·생성 옵션 확인'}</p>`}</div>` : ''}
        ${renderFixRequest()}${renderPropCoverage()}<div class="validation ${errors.length ? 'invalid' : ''}"><strong class="ui-status ${errors.length ? 'is-review' : 'is-ok'}">${errors.length ? `△ 확인 필요 ${errors.length}` : '✓ 경로 연결됨'}</strong>${issues.length ? `<ul>${issues.slice(0,8).map(issue => `<li><button data-action="issue-focus" data-message="${escape(issue.message)}">${escape(issue.message)}</button></li>`).join('')}</ul>` : ``}</div>`}
      </aside>
    </main><footer class="footer ${statusError ? 'error' : ''}"><span>${busy ? '<span class="spinner"></span>' : '●'}</span><span id="status" role="status">${escape(status)}</span></footer>
    <dialog id="discard-dialog">${DIALOG_X}<h2>저장하지 않은 변경이 있습니다</h2><p>다른 프로젝트를 열면 현재 작업이 사라집니다.</p><form method="dialog"><div class="row"><span class="spacer"></span><button value="cancel" autofocus>취소</button><button value="discard" class="danger">저장하지 않고 열기</button></div></form></dialog>
    <dialog id="replace-variants-dialog">${DIALOG_X}<h2>새 후보 묶음을 만들까요?</h2><p>저장하지 않은 후보가 새 목록으로 교체됩니다.</p><form method="dialog"><div class="row"><span class="spacer"></span><button value="cancel" autofocus>취소</button><button value="replace" class="danger">후보 교체하고 생성</button></div></form></dialog>
    <dialog id="asset-delete-dialog" aria-labelledby="asset-delete-title">${DIALOG_X}<h2 id="asset-delete-title">${escape(pendingAssetDeletion?.label ?? '에셋')} 등록을 삭제할까요?</h2><p data-delete-summary>등록 ${pendingAssetDeletion?.ids.length ?? 0}개 · 연결된 소품·벽 부착물 ${pendingAssetDeletion?.placements ?? 0}개를 삭제합니다.</p><p>지형과 Unity 원본은 유지 · 직접 지정한 프리팹은 자동 선택으로 돌아갑니다 · Ctrl+Z로 복원</p><div class="row"><span class="spacer"></span><button type="button" value="cancel" data-action="cancel-delete-bindings" autofocus>취소</button><button type="button" value="delete" data-action="confirm-delete-bindings" class="danger">등록 ${pendingAssetDeletion?.ids.length ?? 0}개 삭제</button></div></dialog>
    <dialog id="codex-dialog">${renderCodexDialog()}</dialog>`;
  if (!uiMounted) { uiMounted = true; setTimeout(() => root.classList.add('forge-mounted'), 900); }
  if (optionQuery) applyOptionSearch(optionQuery);
  const codexDialog = document.querySelector<HTMLDialogElement>('#codex-dialog')!;
  document.querySelectorAll<HTMLDetailsElement>('.left-panel details,.right-panel details').forEach(detail => { const open = detailState.get(detailKey(detail)); if (open !== undefined) detail.open = open; });
  const rightPanel = document.querySelector('.right-panel'), leftPanel = document.querySelector('.forge-create-body');
  if (rightPanel) rightPanel.scrollTop = rightScroll;
  if (leftPanel) leftPanel.scrollTop = createScroll.get(createTab) ?? 0;
  codexDialog.addEventListener('cancel', () => closeCodexDialog());
  if (codexDialogOpen) codexDialog.showModal();
  const assetDeleteDialog = document.querySelector<HTMLDialogElement>('#asset-delete-dialog')!;
  assetDeleteDialog.addEventListener('cancel', event => { event.preventDefault(); pendingAssetDeletion = null; render(); });
  if (pendingAssetDeletion) assetDeleteDialog.showModal();
  if (view === '3d') {
    try { preview = mountPreview(document.querySelector('#preview')!, project.map, { ...designer.previewOptions(), ...(walking ? { walk: { radius: Math.max(.15, Math.min(2, project.settings.levelDesign?.characterRadius ?? .4)), height: Math.max(.6, Math.min(6, project.settings.designer?.headroom ?? project.map.headroom ?? 1.8)), state: walkState, onExit: () => { walking = false; walkState = undefined; render(); } } } : {}), bindings:project.bindings, selected, region: designer.selection(), state: previewState, onSelect:(x,row) => { if (busy) return; selected={x,row}; designer.pick(selected); rightTab='cell'; render(); }, onFixtureSelect:id=>{ if(busy)return; designer.selectFixture(id); const f=project.map.fixtures?.find(f=>f.id===id); if(f){selected={x:f.x,row:f.row};designer.pick(selected);} rightTab='design';render(); }, onMarkerSelect:id=>{if(busy)return;designer.selectMarker(id);const m=project.map.markers?.find(m=>m.id===id);if(m){selected={x:m.x,row:m.row};designer.pick(selected);}rightTab='design';render();} }); }
    catch { document.querySelector('#preview')!.innerHTML = '<p class="no-webgl">3D 렌더링을 시작하지 못했습니다.<br>배치 편집 탭에서 맵을 확인할 수 있습니다.</p>'; }
  }
  if (view === 'grid') { drawGrid(); bindGridPainting(); }
  if (view === 'variants') gallery.mount(document.querySelector<HTMLElement>('#viewport')!);
}
function drawGrid() {
  const svg = document.querySelector('#map-svg');
  if (!svg) return;
  const region = designer.selection();
  const propCells = new Map((project.map.propInstances ?? []).flatMap(prop => prop.cells.map(cell => [`${cell.x}:${cell.row}`, prop.role ?? project.bindings.find(binding => binding.id === prop.bindingId)?.role ?? 'prop'] as const)));
  const propAnchors = new Set((project.map.propInstances ?? []).map(prop => `${prop.x}:${prop.row}`));
  svg.innerHTML = project.map.rows.map((row,z) => Array.from(row).map((tile,x) => {
    const isSelected = selected?.x === x && selected.row === z;
    const inRegion = region && x >= region.x && z >= region.row && x < region.x + region.width && z < region.row + region.height;
    const locked = designer.isLocked({x,row:z});
    const height = project.map.elevations[z][x];
    const ramp = project.map.ramps.find(r=>r.x===x&&r.row===z);
    const port = connectionAt(project.map,x,z);
    const propRole = propCells.get(`${x}:${z}`),fill = propRole === 'vegetation' ? '#76a86f' : propRole === 'decoration' ? '#bd9878' : colors[tile as Tile];
    const text = port ? directions.find(d=>d.value===port.direction)!.arrow : tile === 'R' ? ({0:'↑',90:'→',180:'↓',270:'←'}[ramp?.direction ?? 0]) : propRole === 'vegetation' || propRole === 'decoration' ? propAnchors.has(`${x}:${z}`) ? propRole === 'vegetation' ? '♣' : '✧' : '' : 'DPB'.includes(tile) ? tile : '';
    return `<g><rect x="${x + 0.03}" y="${z + 0.03}" width=".94" height=".94" rx=".07" fill="${fill}" ${isSelected||inRegion?'stroke="#1F6FEB" stroke-width=".1"':locked?'stroke="#ad7199" stroke-width=".08"':port?'stroke="#267f96" stroke-width=".08"':''}></rect>${text ? `<text x="${x+.5}" y="${z+.51}" text-anchor="middle" font-size=".38" fill="#ffffff" pointer-events="none">${text}</text>` : ''}${locked?`<text x="${x+.2}" y="${z+.3}" font-size=".22">◆</text>`:''}${tile!=='_'?`<text x="${x+.5}" y="${z+.83}" text-anchor="middle" font-size=".23" fill="${tile==='.'&&!propRole?'#4B5563':'#ffffff'}" pointer-events="none">${height}</text>`:''}</g>`;
  }).join('')).join('');
}
function bindGridPainting() {
  const svg = document.querySelector<SVGSVGElement>('#map-svg')!;
  let painting = false, changed = false;
  let before:EditSnapshot|undefined;
  const paint = (event: PointerEvent) => {
    if (!painting || busy) return;
    const matrix = svg.getScreenCTM();
    if (!matrix) return;
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    const x = Math.floor(p.x), z = Math.floor(p.y);
    if (x < 0 || z < 0 || x >= project.map.width || z >= project.map.height) return;
    selected = {x,row:z}; rightTab = 'cell';
    if (editMode === 'select') { designer.pick(selected, event.shiftKey || event.type === 'pointermove'); if ((designer.selection()?.width ?? 1)>1 || (designer.selection()?.height ?? 1)>1) rightTab='design'; drawGrid(); return; }
    if (designer.isLocked(selected)) return;
    const port = connectionAt(project.map,x,z), targets = port ? connectionCells(project.map,port) : [selected];
    if (targets.some(designer.isLocked)) return;
    if (editMode === 'paint' && port && port.width > project.map.cellSize && brush !== 'D') { notify('넓은 연결문은 폭을 줄이거나 연결을 해제한 뒤 타일을 바꾸세요.',true); return; }
    if (editMode === 'paint' && project.map.rows[z][x] === brush) return;
    if (editMode === 'height' && (project.map.elevations[z][x] === brushHeight || project.map.rows[z][x] === '_')) return;
    if (!changed) { before=snapshot(); changed = true; }
    try {if (editMode === 'height') for (const cell of targets) project.map.elevations[cell.row][cell.x] = brushHeight;
    else replaceTile(x,z,brush);}catch(error){notify(error instanceof Error?error.message:String(error),true);}
    drawGrid();
  };
  svg.addEventListener('pointerdown', event => { if (event.button !== 0 || busy) return; painting = true; changed = false; svg.setPointerCapture(event.pointerId); paint(event); });
  svg.addEventListener('pointermove', paint);
  const finish = () => { if (painting) { painting = false; if (changed&&before) {try{project.map=synchronizeStructures(project.map);const errors=[...propValidationIssues(project.map,project.bindings),...wallMountIssues(project.map,project.bindings),...teleportIssues(project.map,project.bindings)].filter(i=>i.severity==='error');if(errors.length)throw new Error(errors[0].message);history.push(before);if(history.length>50)history.shift();future.length=0;dirty=true;queueRecovery();notify('배치를 수정하고 자동 천장·벽을 갱신했습니다.');}catch(error){Object.assign(project,before);notify(error instanceof Error?error.message:String(error),true);}}render(); } };
  svg.addEventListener('pointerup', finish);
  svg.addEventListener('pointercancel', finish);
}
function restore(edit:EditSnapshot) { Object.assign(project,structuredClone(edit)); attemptConcept=undefined; dirty=true; queueRecovery();render(); }
function undo() { if (busy || !history.length) return; future.push(snapshot()); restore(history.pop()!); }
function redo() { if (busy || !future.length) return; history.push(snapshot()); restore(future.pop()!); }

// Every dialog closes the same way: ✕, 취소 or a click on the dimmed backdrop (never confirms anything).
function dismissDialog(dialog: HTMLDialogElement | null) {
  if (!dialog?.open) return;
  if (dialog.id === 'codex-dialog') closeCodexDialog();
  else if (dialog.id === 'asset-delete-dialog') { pendingAssetDeletion = null; dialog.close('cancel'); render(); }
  else dialog.close('cancel');
}
function clearSelection() { selected = null; designer.clearSelection(); }
root.addEventListener('click', async event => {
  const clicked = event.target as HTMLElement;
  if (clicked instanceof HTMLDialogElement) {
    const box = clicked.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dismissDialog(clicked);
    return;
  }
  if (clicked.closest('[data-dialog-close]')) { dismissDialog(clicked.closest('dialog')); return; }
  if (gallery.click(event.target as HTMLElement)) return;
  const button = (event.target as HTMLElement).closest<HTMLElement>('button');
  if (!button || (button as HTMLButtonElement).disabled) return;
  if (handleSegClick(button)) return;
  if (button.dataset.createTab) { selectCreateTab(button.dataset.createTab as CreateTab); return; }
  if (button.dataset.searchClear !== undefined) { clearOptionSearch(true); return; }
  if (button.dataset.panelToggle) { if (button.dataset.panelToggle === 'left') leftCollapsed = !leftCollapsed; else rightCollapsed = !rightCollapsed; render(); return; }
  if (button.dataset.expandCreate) { leftCollapsed = false; createTab = button.dataset.expandCreate as CreateTab; render(); return; }
  if (button.dataset.expandRight) { rightCollapsed = false; rightTab = button.dataset.expandRight as typeof rightTab; render(); return; }
  if (button.dataset.openExport !== undefined) { rightTab = 'export'; rightCollapsed = false; if (view === 'variants') view = '3d'; render(); return; }
  if (await designer.click(button)) return;
  if (button.dataset.view) { view = button.dataset.view as typeof view; render(); return; }
  if (button.dataset.brush) { brush = button.dataset.brush as Tile; editMode='paint'; render(); return; }
  if (button.dataset.editMode) { editMode = button.dataset.editMode as typeof editMode; rightTab='cell'; render(); return; }
  if (button.dataset.rightTab) { rightTab = button.dataset.rightTab as typeof rightTab; render(); return; }
  if (button.dataset.focusTarget) { const target = document.querySelector<HTMLElement>(button.dataset.focusTarget); target?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); target?.focus(); return; }
  const action = button.dataset.action;
  if (busy && action !== 'cancel') return;
  if (action === 'cancel-delete-bindings') { pendingAssetDeletion = null; render(); return; }
  if (action === 'clear-selection') { clearSelection(); render(); return; }
  if (action === 'disconnect-project') {
    if (unresolvedUnityBuild()) return;
    assets = []; projectPath = ''; newAssetGuid = ''; resetUnityConnection();
    notify('Unity 프로젝트 연결을 해제했습니다. 등록한 에셋은 유지됩니다.'); render(); return;
  }
  if (action === 'clear-prop-catalog') { importedPropCatalog = null; notify('가져온 크기 목록을 비웠습니다. 등록한 에셋의 크기는 유지됩니다.'); render(); return; }
  if (action === 'clear-draft') {
    if (!project.generationDraft) return;
    markHistory(); delete project.generationDraft; attemptConcept = undefined;
    notify('설계도 초안을 지웠습니다. 되돌리기로 복원할 수 있습니다.'); render(); return;
  }
  if (action === 'ai-fix') { await runGeneration('fix'); return; }
  if (action === 'unapply-candidate') {
    if (!candidateUndoable()) return;
    const label = appliedCandidate!.label; appliedCandidate = undefined;
    notify(`${label} 사용을 취소하고 이전 맵으로 돌아갔습니다.`); undo(); return;
  }
  if (action === 'bulk-delete-bindings') {
    const ids = deletionTargets().map(binding => binding.id);
    if (!ids.length) return;
    try {
      const result = removeAssetBindings(project, ids);
      pendingAssetDeletion = { ids, label: deletionScopeLabel(), placements: result.removedPropInstances + (result.removedWallFixtures ?? 0) };
      render();
    } catch (error) { notify(error instanceof Error ? error.message : String(error), true); }
    return;
  }
  if (action === 'confirm-delete-bindings') {
    if (!pendingAssetDeletion) return;
    const ids = pendingAssetDeletion.ids;
    pendingAssetDeletion = null;
    try {
      const result = removeAssetBindings(project, ids);
      if (result.removedBindings) {
        markHistory(); project = result.project; furnishingResult = undefined;
        notify(`에셋 등록 ${result.removedBindings}개와 연결된 소품·벽 부착물 ${result.removedPropInstances + (result.removedWallFixtures ?? 0)}개를 삭제했습니다. 지형은 유지했습니다. 되돌리기(Ctrl+Z)로 복원할 수 있습니다.`);
      }
    } catch (error) { notify(error instanceof Error ? error.message : String(error), true); }
    render(); return;
  }
  if (selected && designer.isLocked(selected) && ['add-connection','remove-connection','raise','lower'].includes(action ?? '')) {notify('수정하려면 셀 잠금을 해제하세요.',true);return;}
  if(action==='issue-focus'){const match=button.dataset.message?.match(/\((\d+),\s*(\d+)\)/);if(match){selected={x:Number(match[1]),row:Number(match[2])};designer.pick(selected);rightTab='cell';view='grid';render();}return;}
  if(action==='dismiss-recovery'){recoveries=[];render();return;}
  if(action==='toggle-recoveries'){recoveriesOpen=!recoveriesOpen;recoveryRemoval='';render();return;}
  if(action==='remove-recovery'){
    const id=button.dataset.recovery??'';
    if(recoveryRemoval!==id){recoveryRemoval=id;render();return;}
    recoveryRemoval='';
    try{await requireDesktop().removeRecovery(id);recoveries=recoveries.filter(entry=>entry.id!==id);}catch(error){notify(String(error),true);}
    render();return;
  }
  if(action==='recover'){
    const id=button.dataset.recovery??'';
    let loaded:ProjectFile|null=null;
    try{loaded=await requireDesktop().loadRecovery(id);}catch(error){notify(`복구 사본을 읽지 못했습니다: ${String(error)}`,true);return;}
    if(!loaded){recoveries=recoveries.filter(entry=>entry.id!==id);notify('복구 사본이 더 이상 없습니다.',true);render();return;}
    if(busy)return;
    startRecovery(id);markHistory();project=loaded;attemptConcept=undefined;recoveries=recoveries.filter(entry=>entry.id!==id);recoveryRemoval='';assets=[];projectPath='';resetUnityConnection();importedPropCatalog=null;selected=null;designer.reset();isSample=false;notify('자동 저장 사본을 복구했습니다. Unity 프로젝트를 다시 연결해 주세요.');render();return;}
  if (action === 'connection-select') { view='grid'; editMode='select'; rightTab='cell'; render(); return; }
  if (action === 'select-connection') {
    const c=project.map.connections.find(c=>c.id===button.dataset.id);
    if(c) { selected={x:c.x,row:c.row}; rightTab='cell'; editMode='select'; render(); } return;
  }
  if (action === 'add-connection' && selected) {
    const {x,row}=selected;
    if(project.map.connections.length>=1600||connectionAt(project.map,x,row))return;
    const facings=directions.filter(d=>(project.map.rows[row+d.dr]?.[x+d.dx]??'_')==='_' && '.DRB'.includes(project.map.rows[row-d.dr]?.[x-d.dx]??'_'));
    let changed:GridMap|undefined,errorMessage='연결문은 바깥이 빈 공간이고 안쪽에 통행 바닥이 있는 외곽에 추가하세요.';
    for(const facing of facings) {
      try {
        changed=addMapConnection(project.map,{id:`port_${crypto.randomUUID()}`,label:`연결문 ${project.map.connections.length+1}`,x,row,direction:facing.value,width:project.settings.connectionWidth??project.settings.cellSize,height:project.settings.connectionHeight??3,kind:'default'},project.bindings);
        break;
      } catch(error) {errorMessage=error instanceof Error?error.message:String(error);}
    }
    if(changed)editMap(()=>{project.map=changed!;});else notify(errorMessage,true);
    return;
  }
  if(action==='remove-connection') {
    const connection = project.map.connections.find(c=>c.id===button.dataset.id); if (!connection) return;
    if (connectionCells(project.map,connection).some(designer.isLocked)) { notify('연결문에 잠긴 셀이 있습니다. 먼저 잠금을 해제하세요.',true); return; }
    try {
      const changed = connection.width > project.map.cellSize ? updateConnectionGeometry(project.map, connection.id, { width: project.map.cellSize }, project.bindings) : structuredClone(project.map);
      changed.connections = changed.connections.filter(c=>c.id!==connection.id);
      editMap(()=>{project.map=changed;});
    } catch (error) { notify(error instanceof Error ? error.message : String(error),true); }
    return;
  }
  if (action === 'bulk-scale' || action === 'fit-cell-scale') {
    try {
      const count = project.bindings.filter(binding => matchesScaleScope(binding.role, bulkScope)).length;
      if (!count) { notify('조정할 에셋을 먼저 추가하세요.', true); return; }
      const axes = Object.fromEntries(Object.entries(bulkAxes).filter(([, value]) => value.trim() !== '').map(([axis, value]) => [axis, Number(value)]));
      const changed = scaleAssets(project.bindings, bulkScope, action === 'fit-cell-scale' ? { kind: 'cell', cellSize: project.map.cellSize } : { kind: bulkMode, axes });
      const checked = validateBindingEdit({ ...project, bindings: changed });
      markHistory(); project.bindings = checked.bindings;
      notify(`${count}개 에셋의 배율을 조정했습니다. Unity로 다시 내보내면 적용됩니다.`); render();
    } catch (error) { notify(error instanceof Error ? error.message : String(error), true); }
    return;
  }
  if (action === 'furnish-map') return task(async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
    const result = furnishExistingMap(project.map, project.settings, project.bindings, { props: furnishProps, decorations: furnishDecorations });
    if (!result.unchanged) {
      const checked = parseProjectFile({ ...project, map: result.map });
      markHistory(); project.map = checked.map;
    }
    furnishingResult = { map: project.map, result };
    notify(result.unchanged ? '추가 배치가 없습니다. 목표 달성 여부와 배치 조건을 확인하세요.' : `지형을 유지하고 소품 ${result.addedProps}개·장식 ${result.addedDecorations}개를 ${result.usedBindingIds.length}종으로 배치했습니다.`);
  }, '지형을 유지하며 소품·장식의 크기와 동선을 검사합니다…', false);
  if (action === 'rearrange-props') return task(async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
    const settings = { ...project.settings, designer: { ...DEFAULT_DESIGNER, ...project.settings.designer, propLayout: 'grouped' as const } };
    const result = rearrangeMapProps(project.map, settings, project.bindings, { props: furnishProps, decorations: furnishDecorations, includeUnknown: rearrangeUnknown });
    if (!result.unchanged) {
      const checked = parseProjectFile({ ...project, map: result.map });
      markHistory(); project.map = checked.map;
    }
    furnishingResult = { map: project.map, result };
    notify(result.unchanged ? '재정리할 변경이 없습니다. 보존 대상과 배치 조건을 확인하세요.' : `묶음 ${result.groupCount}개로 재정리했습니다. 이동 ${result.movedProps}개 · 보존 ${result.preservedProps}개 · 추가 ${result.addedProps + result.addedDecorations}개 · 제외 ${result.removedProps}개.`);
  }, '기존 지형과 수동 배치를 보존하며 소품 묶음을 재정리합니다…', false);
  if(action==='add-binding') {
    const asset=assets.find(a=>a.guid===newAssetGuid);
    if(!asset||project.bindings.length>=MAX_BINDINGS)return;
    const binding:AssetBinding={id:`asset_${crypto.randomUUID()}`,label:asset.name.slice(0,80),role:newAssetRole,prefabGuid:asset.guid,prefabPath:asset.path,scale:['prop','decoration','vegetation'].includes(newAssetRole)?{x:1,y:1,z:1}:defaultAssetScale(newAssetRole,project.map.cellSize),offset:{x:0,y:0,z:0},rotationY:0,...((newAssetRole==='stair'||newAssetRole==='slope')?{stairNativeRise:1}:{})};
    if(['prop','decoration','vegetation'].includes(newAssetRole))binding.prop=suggestPropDefinition(binding);
    const measured = applyImportedPropBounds(binding, importedPropCatalog);
    markHistory(); project.bindings.push(measured);
    notify(`에셋을 추가했습니다. 현재 ${project.bindings.length}개입니다.${measured.prop?.size ? ' 가져온 원본 크기도 적용했습니다.' : ''}`); render(); return;
  }
  if(action==='refit-prop-instance') {
    try {
      const prop=project.map.propInstances?.find(p=>p.id===button.dataset.id);if(!prop)return;
      const report=project.settings.levelDesign?analyzeLevelDesign(project.map,project.settings):undefined;
      const changed=replacePropInstance(project.map,prop.id,prop.bindingId,project.settings,project.bindings,report?[...report.reservedEntryCells,...report.combatCells]:[]);
      markHistory();project.map=changed;notify('현재 프리팹 크기로 전체 점유 영역을 다시 검사했습니다.');
    }catch(error){notify(error instanceof Error?error.message:String(error),true);}
    render();return;
  }
  if(action==='remove-prop-instance') {
    try { const changed=removePropInstance(project.map,button.dataset.id??'');markHistory();project.map=changed;notify('소품 전체를 삭제하고 바닥을 유지했습니다.'); }
    catch(error){notify(error instanceof Error?error.message:String(error),true);}
    render();return;
  }
  if(action==='remove-binding') {
    if(!project.bindings.some(b=>b.id===button.dataset.id))return;
    const used=project.map.propInstances?.filter(p=>p.bindingId===button.dataset.id)??[];
    if(used.length){notify(`이 프리팹을 사용하는 소품이 ${used.length}개 있습니다. 소품을 교체하거나 삭제한 뒤 에셋을 삭제하세요.`,true);return;}
    try {
      const result = removeAssetBindings(project, [button.dataset.id!]);
      markHistory(); project = result.project; furnishingResult = undefined;
      notify(`에셋을 삭제했습니다.${result.removedWallFixtures ? ` 연결된 벽 부착물 ${result.removedWallFixtures}개도 제거했습니다.` : ''} 이 에셋을 지정했던 셀은 자동 순환으로 돌아갑니다. 되돌리기로 복원할 수 있습니다.`);
    } catch (error) { notify(error instanceof Error ? error.message : String(error), true); }
    render();return;
  }
  if (action === 'assets-tab') { rightTab='assets'; render(); return; }
  if (action === 'height-brush') { editMode='height'; view='grid'; render(); return; }
  if ((action === 'raise' || action === 'lower') && selected) return setSelectedHeight(project.map.elevations[selected.row][selected.x] + project.settings.elevationStep * (action==='raise'?1:-1));
  if (action === 'undo') return undo();
  if (action === 'redo') return redo();
  if (action === 'codex') return openCodexDialog();
  if (action === 'close-codex') return closeCodexDialog();
  if (action === 'codex-login-cancel') { loginPending = false; clearTimeout(loginTimer); codex = { ...codex, message: '로그인 대기를 멈췄습니다. 브라우저에서 마쳤다면 새로고침하세요.' }; updateCodexControls(); return; }
  if (action === 'codex-refresh') return refreshCodex();
  if (action === 'codex-select') return refreshCodex(true);
  if (action === 'claude-refresh') return refreshClaude();
  if (action === 'claude-select') return refreshClaude(true);
  if (action === 'codex-login') {
    if (loginPending || codexChecking) return;
    loginPending = true; loginDeadline = Date.now() + 10 * 60 * 1000; updateCodexControls();
    try { await requireDesktop().startCodexLogin(); await refreshCodex(); }
    catch (error) { loginPending = false; codex = { ...codex, state: 'error', message: error instanceof Error ? error.message : String(error) }; updateCodexControls(); }
    return;
  }
  if (action === 'cancel') { generationCancelled=true; try { await api?.cancelGeneration(); } catch (error) { notify(String(error), true); } return; }
  if (action === 'demo') {
    startRecovery(); markHistory(); project.map = createDemoMap(); delete project.generationDraft; delete project.concept; delete project.blueprintDataUrl; attemptConcept=undefined; designer.reset(); isSample = true; selected=null; project.settings.cellSize = project.map.cellSize; project.settings.maxStepHeight=project.map.maxStepHeight;
    notify('샘플 맵을 불러왔습니다. 데모는 AI 호출 없이 제공됩니다.'); render(); return;
  }
  if (action === 'scan') return task(async () => {
    let result;
    try { result = await requireDesktop().scanProject(); }
    catch (error) { assets = []; projectPath = ''; resetUnityConnection(); throw error; }
    if (!result) { notify('폴더 연결을 취소했습니다.'); return; }
    assets = result.assets; projectPath = result.projectPath; resetUnityConnection();
    const movedMessage = followScannedPaths(assets);
    let catalogMessage = '';
    if (importedPropCatalog) {
      const guids = new Set(assets.map(asset => asset.guid.toLowerCase()));
      const matching = importedPropCatalog.assets.filter(asset => guids.has(asset.guid.toLowerCase()));
      importedPropCatalog = matching.length ? { version: importedPropCatalog.version, assets: matching } : null;
      catalogMessage = matching.length ? ` 가져온 크기 ${matching.length}개가 이 프로젝트와 일치합니다.` : ' 가져온 크기가 이 프로젝트와 일치하지 않아 보관 목록을 비웠습니다. 이 프로젝트의 크기 JSON을 가져와 주세요.';
    }
    if(!assets.some(a=>a.guid===newAssetGuid))newAssetGuid='';
    notify(`프로젝트 프리팹 ${assets.length}개를 선택용 목록에 불러왔습니다. 등록된 에셋은 ${project.bindings.length}개입니다.${movedMessage}${catalogMessage}${result.warnings.length ? ' ' + result.warnings.join(' ') : ''}`);
  }, 'Unity 프리팹 목록을 읽고 있습니다…', false);
  if (action === 'import-unity-asset-catalog') return task(async () => {
    const desktop = requireDesktop();
    if (!desktop.importUnityAssetCatalog) throw new Error('이 실행 파일은 Unity 표시 프리팹 가져오기를 지원하지 않습니다. 최신 앱을 실행해 주세요.');
    if (!projectPath) throw new Error('먼저 Unity 프로젝트 폴더를 연결해 주세요.');
    if (unresolvedUnityBuild()) throw new Error('진행 중인 Unity 프리팹 생성의 결과를 먼저 확인해 주세요.');
    unityCatalogReport = null;
    let response;
    try { response = await desktop.importUnityAssetCatalog(unityEndpoint); }
    catch (error) {
      // Offer the server button right where the person is when the server is the problem.
      if (/MCP 서버가 꺼져|Start Session/.test(error instanceof Error ? error.message : String(error))) serverHint = true;
      throw error;
    }
    // Paths of moved prefabs are brought up to date first; otherwise one moved wall piece rejects the whole import.
    const movedMessage = followScannedPaths(response.scan.assets);
    const result = importUnityAssetCatalogBindings(project.bindings, response.catalog, response.scan.assets, project.map.cellSize);
    const checked = validateBindingEdit({ ...project, bindings: result.bindings });
    const errors = propValidationIssues(checked.map, checked.bindings).filter(issue => issue.severity === 'error');
    if (errors.length) throw new Error(`${errors[0].message} 기존 배치와 충돌하여 가져오기를 적용하지 않았습니다.`);
    if (JSON.stringify(checked.bindings) !== JSON.stringify(project.bindings)) {
      markHistory(); project.bindings = checked.bindings;
    }
    assets = response.scan.assets; projectPath = response.scan.projectPath;
    importedPropCatalog = { version: 2, assets: result.catalog.assets.map(entry => ({
      guid: entry.guid, size: structuredClone(entry.size), bounds: structuredClone(entry.bounds),
      ...(entry.wallMount ? { wallMount: structuredClone(entry.wallMount) } : {}),
    })) };
    if (!assets.some(asset => asset.guid === newAssetGuid)) newAssetGuid = '';
    furnishingResult = undefined;
    const counts = roles.flatMap(({ role, label }) => {
      const count = result.byRole[role];
      return count && (count.added || count.updated) ? [{ label, ...count }] : [];
    });
    const summary = `신규 등록 ${result.added}개 · 기존 크기 갱신 ${result.updated}개 · 제외 ${result.skipped.length}개.${result.catalog.propSets !== undefined ? ` Unity 세트 ${result.propSetCount}개 · 소속 프리팹 ${result.propSetMembers}종.` : ''}`;
    unityCatalogReport = { summary: `${summary}${movedMessage}`, counts, details: result.skipped, warnings: [...new Set([...response.scan.warnings, ...response.warnings])] };
    notify(`${summary}${movedMessage}`);
  }, 'Unity에 표시된 프리팹과 크기를 가져옵니다. 최초 실행은 스크립트 준비·컴파일을 기다립니다…', false);
  if (action === 'import-prop-catalog') return task(async () => {
    const desktop = requireDesktop();
    if (!desktop.importPropCatalog) throw new Error('이 실행 파일은 소품 크기 가져오기를 지원하지 않습니다. 최신 앱을 다시 실행해 주세요.');
    const value = await desktop.importPropCatalog();
    if (value === null) { notify('소품 크기 가져오기를 취소했습니다.'); return; }
    // Reject invalid JSON before opening a second dialog or changing the connected project.
    preparePropBoundsImport([], value, null);
    let connected = null;
    if (!projectPath) {
      notify('프리팹을 일괄 등록할 Unity 프로젝트 폴더를 선택하세요.');
      connected = await desktop.scanProject();
      if (!connected) { notify('폴더 선택을 취소하여 크기와 프리팹을 등록하지 않았습니다.'); return; }
    }
    const result = importPropCatalogBindings(project.bindings, value, connected?.assets ?? assets, propCatalogRole);
    const checked = validateBindingEdit({ ...project, bindings: result.bindings });
    if (JSON.stringify(checked.bindings) !== JSON.stringify(project.bindings)) {
      markHistory(); project.bindings = checked.bindings;
    }
    if (connected) {
      assets = connected.assets; projectPath = connected.projectPath; resetUnityConnection(); followScannedPaths(assets);
      if (!assets.some(asset=>asset.guid===newAssetGuid)) newAssetGuid = '';
    }
    importedPropCatalog = result.catalog;
    furnishingResult = undefined;
    const missing = result.missing ? ` 파일에 없는 기존 소품·장식·식생 ${result.missing}개의 크기는 유지했습니다.` : '';
    const unmatched = result.unmatched ? ` 프로젝트와 일치하지 않는 ${result.unmatched}개는 제외했습니다.` : '';
    const otherRoles = result.existingOtherRoles ? ` 이미 다른 종류로 등록된 ${result.existingOtherRoles}개는 유지했습니다.` : '';
    const warnings = connected?.warnings.length ? ` ${connected.warnings.join(' ')}` : '';
    notify(`프리팹 크기 ${result.available}개 · 신규 등록 ${result.added}개 · 기존 크기 갱신 ${result.updated}개.${missing}${unmatched}${otherRoles}${warnings}`, result.unmatched > 0);
  }, '크기를 가져오고 프리팹을 일괄 등록합니다…', false);
  if (action === 'generate') return runGeneration('all');
  if (action === 'generate-variants') return runVariantGeneration();
  if (action === 'generate-image') return runGeneration('image');
  if (action === 'extract') return runGeneration('extract');
  if (action === 'save') return task(async () => {
    const path = await requireDesktop().saveProject(project);
    if (path) { dirty = false; finishRecovery(); notify(`저장 완료: ${path}`); } else notify('저장을 취소했습니다.');
  }, '프로젝트를 저장합니다…', false);
  if (action === 'open') {
    if (dirty) {
      const dialog = document.querySelector<HTMLDialogElement>('#discard-dialog')!;
      dialog.returnValue = 'cancel';
      const answer = new Promise<boolean>(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'discard'), { once:true }));
      dialog.showModal();
      if (!await answer) return;
    }
    return task(async () => {
    const loaded = await requireDesktop().openProject();
    if (loaded) { startRecovery(); designer.reset(); project = loaded; attemptConcept=undefined; assets = []; projectPath = ''; resetUnityConnection(); importedPropCatalog = null; history.length = 0; future.length = 0; dirty = false; isSample = false; view = '3d'; selected=null; notify('프로젝트를 열었습니다. 내보내려면 원본 Unity 프로젝트를 연결해 주세요.'); }
    else notify('열기를 취소했습니다.');
    }, '프로젝트를 불러옵니다…', false);
  }
  if (action === 'remove-wall-placeholders') {
    let removed = 0;
    editMap(() => { const result = removeWallPlaceholders(project.map); project.map = result.map; removed = result.removed; });
    if (removed && !project.map.fixtures?.some(fixture => fixture.wall?.placeholder)) { notify(`임시 부착물 ${removed}개를 뺐습니다. 되돌리기로 복원할 수 있습니다.`); render(); }
    return;
  }
  if (action === 'unity-build') return runUnityAction('build');
  if (action === 'unity-build-status') return runUnityAction('status');
  if (action === 'walk-toggle') {
    walking = !walking; walkState = undefined; render();
    // Keys belong to the preview from the first press, not to the button that was clicked.
    if (walking) document.querySelector<HTMLElement>('#preview canvas')?.focus({ preventScroll: true });
    return;
  }
  if (action === 'unity-build-abandon') { unityAbandonAsked = unityBuild?.requestId; render(); return; }
  if (action === 'unity-build-abandon-cancel') { unityAbandonAsked = undefined; render(); return; }
  if (action === 'unity-build-abandon-confirm') return abandonUnityBuild();
  if (action === 'unity-check') return runUnityAction('check');
  if (action === 'unity-start-server') return task(async () => {
    const desktop = requireDesktop();
    if (!desktop.startUnityServer) throw new Error('이 실행 파일은 MCP 서버 켜기를 지원하지 않습니다. 최신 앱을 실행해 주세요.');
    unityConnection = await desktop.startUnityServer(unityEndpoint);
    serverHint = unityConnection.state === 'error';
    notify(unityConnection.message, unityConnection.state === 'error');
  }, 'MCP 서버를 켜고 있습니다… 처음에는 내려받느라 1분쯤 걸릴 수 있어요.', false);
  if (action === 'unity-prepare') return runUnityAction('prepare');
  if (action === 'export') return task(async () => {
    const path = await requireDesktop().exportBundle(project);
    notify(path ? `내보내기 완료: ${path} — ZIP 안내문에 따라 Unity에서 프리팹을 생성하세요.` : '내보내기를 취소했습니다.');
  }, 'Unity 가져오기 묶음을 생성합니다…', false);
});

root.addEventListener('input', event => {
  const input = event.target as HTMLInputElement;
  if (input.id === 'optionSearch') { optionQuery = input.value; applyOptionSearch(optionQuery); return; }
  if (input.id === 'prompt') { project.settings.prompt = input.value; dirty = true; queueRecovery(); }
  if (input.id === 'codexModel') { project.settings.codexModel = input.value.trim(); dirty = true; queueRecovery(); }
});
root.addEventListener('change', event => {
  const input = event.target as HTMLInputElement;
  if (input.id === 'optionSearch') return;
  if (busy) return;
  if (input.id === 'generationMethod' && (input.value === 'image' || input.value === 'direct')) {
    project.settings.generationMethod = input.value; dirty = true; queueRecovery(); render(); return;
  }
  if (input.id === 'claudeModel') { void saveAiPreferences({ ...aiPrefs, claudeModel: input.value.trim() }); return; }
  if (input.id === 'unityEndpoint') {
    unityEndpoint = input.value.trim() || DEFAULT_UNITY_ENDPOINT;
    try { localStorage.setItem('baekho.unityEndpoint', unityEndpoint); } catch { /* Connection still works without persisted settings. */ }
    resetUnityConnection(); render(); return;
  }
  queueMicrotask(queueRecovery);
  if (input.id === 'bulkDeleteScope') {
    if (['all', 'props', ...roles.map(item => item.role)].includes(input.value)) bulkDeleteScope = input.value as DeleteScope;
    render(); return;
  }
  if (designer.change(input)) return;
  if (input.dataset.propInstanceYaw) {
    try {
      if (!input.value.trim()) throw new Error('소품 회전각을 입력해 주세요.');
      const report = project.settings.levelDesign ? analyzeLevelDesign(project.map, project.settings) : undefined;
      const changed = rotatePropInstance(project.map, input.dataset.propInstanceYaw, Number(input.value), project.settings, project.bindings,
        report ? [...report.reservedEntryCells, ...report.combatCells] : []);
      markHistory(); project.map = changed;
      notify('소품 회전과 전체 점유 영역을 검사했습니다. 이 묶음은 수동 배치로 보존됩니다.');
    } catch (error) { notify(error instanceof Error ? error.message : String(error), true); }
    render(); return;
  }
  if (input.dataset.wallBinding && input.dataset.wallField) {
    try {
      const index = project.bindings.findIndex(binding => binding.id === input.dataset.wallBinding); if (index < 0) return;
      const binding = handleWallMountField(project.bindings[index], input.dataset.wallField, input.type === 'checkbox' ? input.checked : input.value);
      const checked = validateBindingEdit({ ...project, bindings: project.bindings.map((item, i) => i === index ? binding : item) });
      markHistory(); project.bindings = checked.bindings; render();
    } catch (error) { notify(error instanceof Error ? error.message : String(error), true); render(); }
    return;
  }
  if(input.dataset.generationControl){try{const settings=updateGenerationControl(project.settings,input.dataset.generationControl,input.type==='checkbox'?String(input.checked):input.value);markHistory();project.settings=settings;render();}catch(error){notify(error instanceof Error?error.message:String(error),true);render();}return;}
  if(input.dataset.propBinding&&input.dataset.propField){
    try{
      const index=project.bindings.findIndex(b=>b.id===input.dataset.propBinding);if(index<0)return;
      if(input.dataset.propField==='role'){
        const checked=validateBindingEdit(reclassifyPropBinding(project,input.dataset.propBinding,input.value));
        markHistory();project.bindings=checked.bindings;project.map=checked.map;
        notify(`에셋과 해당 배치물의 분류를 ${input.value==='vegetation'?'식생':'장식'}으로 바꿨습니다.`);
      }else{
        const binding=handlePropField(project.bindings[index],input.dataset.propField,input.type==='checkbox'?input.checked:input.value);
        const bindings=project.bindings.map((b,i)=>i===index?binding:b),checked=validateBindingEdit({...project,bindings});
        markHistory();project.bindings=checked.bindings;
      }
      render();
    }catch(error){notify(error instanceof Error?error.message:String(error),true);render();}
    return;
  }
  if (selected && designer.isLocked(selected) && (['selectedTile','selectedHeight','rampDirection','rampRise'].includes(input.id) || input.dataset.connection || input.dataset.cellBinding)) { notify('수정하려면 셀 잠금을 해제하세요.',true);render();return; }
  if (input.id === 'variantCount') { const count = Number(input.value); if (Number.isInteger(count) && count >= 2 && count <= 8) variantCount = count; render(); return; }
  if (input.id === 'bulkScaleScope') { bulkScope = input.value as ScaleScope; render(); return; }
  if (input.id === 'bulkScaleMode') { bulkMode = input.value as typeof bulkMode; render(); return; }
  if (input.dataset.bulkAxis) { bulkAxes[input.dataset.bulkAxis as keyof typeof bulkAxes] = input.value; return; }
  if (input.dataset.furnishControl) {
    const field = input.dataset.furnishControl;
    if (field === 'props') furnishProps = input.checked;
    else if (field === 'decorations') furnishDecorations = input.checked;
    else if (field === 'includeUnknown') rearrangeUnknown = input.checked;
    else if (field === 'layout') {
      if (!['legacy', 'balanced', 'grouped'].includes(input.value)) { notify('알 수 없는 소품 배치 방식입니다.', true); render(); return; }
      markHistory();
      project.settings.designer = { ...(project.settings.designer ?? DEFAULT_DESIGNER), propLayout: input.value as NonNullable<NonNullable<ProjectFile['settings']['designer']>['propLayout']> };
    }
    else {
      const value = Number(input.value), maximum = field === 'coverage' ? 30 : 100;
      if (!['coverage', 'density'].includes(field) || !Number.isInteger(value) || value < 1 || value > maximum) { notify(`1~${maximum} 사이의 정수를 입력하세요.`, true); render(); return; }
      markHistory();
      project.settings.designer = { ...(project.settings.designer ?? DEFAULT_DESIGNER), [field === 'coverage' ? 'propCoverage' : 'decorationDensity']: value };
    }
    furnishingResult = undefined;
    render(); return;
  }
  if(input.id==='newAssetRole') {newAssetRole=input.value as AssetRole;render();return;}
  if(input.id==='propCatalogRole') {if(['prop','decoration','vegetation','light'].includes(input.value))propCatalogRole=input.value as typeof propCatalogRole;render();return;}
  if(input.id==='newAssetGuid') {newAssetGuid=input.value;render();return;}
  if(input.id==='connectionCount') {
    const value=Number(input.value);
    if(!Number.isInteger(value)||value<1||value>16){notify('AI 연결문 개수는 1~16개의 정수로 입력해 주세요.',true);render();return;}
    project.settings.connectionCount=value;dirty=true;notify('연결문 개수는 다음 AI 설계와 분석에 적용됩니다.');render();return;
  }
  if(input.dataset.connection && selected) {
    const c=connectionAt(project.map,selected.x,selected.row);
    if(!c)return;
    if (connectionCells(project.map,c).some(designer.isLocked)) { notify('연결문에 잠긴 셀이 있습니다. 먼저 잠금을 해제하세요.',true); render(); return; }
    const key=input.dataset.connection, value=input.value.trim();
    if(key==='label'||key==='kind') {
      if(!value||value.length>(key==='kind'?40:80)||(key==='kind'?!/^[A-Za-z0-9_-]+$/.test(value):/[\u0000-\u001f\u007f]/.test(value))){notify('연결문 이름과 종류를 확인해 주세요. 종류는 영문·숫자·_·-만 사용할 수 있습니다.',true);render();return;}
      markHistory();c[key]=value;
    } else {
      const number=Number(value);
      if(!Number.isFinite(number)||(key==='direction'?![0,90,180,270].includes(number):number<.25||number>(key==='width'?40:20))){notify('연결문의 방향·폭·높이를 확인해 주세요.',true);render();return;}
      try {
        const changed = updateConnectionGeometry(project.map, c.id, { [key]: number }, project.bindings);
        markHistory(); project.map = changed;
        notify('연결문의 개구부와 크기를 함께 조정했습니다.');
      } catch (error) { notify(error instanceof Error ? error.message : String(error), true); }
    }
    render();return;
  }
  if(input.dataset.propInstanceBinding || input.hasAttribute('data-insert-prop')) {
    if(!input.value||!selected)return;
    try {
      const report=project.settings.levelDesign?analyzeLevelDesign(project.map,project.settings):undefined;
      const reserved=report?[...report.reservedEntryCells,...report.combatCells]:[];
      const changed=input.dataset.propInstanceBinding
        ?replacePropInstance(project.map,input.dataset.propInstanceBinding,input.value,project.settings,project.bindings,reserved)
        :insertPropInstance(project.map,selected,input.value,project.settings,project.bindings,reserved);
      markHistory();project.map=changed;notify('프리팹과 전체 점유 영역을 검사해 소품을 배치했습니다.');
    } catch(error){notify(error instanceof Error?error.message:String(error),true);}
    render();return;
  }
  if(input.dataset.cellBinding && selected) {
    const {x,row}=selected, role=input.dataset.cellBinding as AssetRole;
    if(input.value&&!project.bindings.some(b=>b.id===input.value&&b.role===role))return;
    markHistory();project.map.assetOverrides=project.map.assetOverrides.filter(o=>o.x!==x||o.row!==row||o.role!==role);
    if(input.value)project.map.assetOverrides.push({x,row,role,bindingId:input.value});render();return;
  }
  if (input.dataset.lightAnchor) {
    const binding = project.bindings.find(b => b.id === input.dataset.lightAnchor); if (!binding) return;
    try {
      const changed = structuredClone(project.bindings), item = changed.find(b => b.id === binding.id)!;
      if (input.value) item.lightAnchor = input.value as 'wall' | 'ceiling'; else delete item.lightAnchor;
      const checked = validateBindingEdit({ ...project, bindings: changed });
      markHistory(); project.bindings = checked.bindings; render();
    } catch (error) { notify(error instanceof Error ? error.message : String(error), true); render(); }
    return;
  }
  if(input.dataset.bindingLabel) {
    const b=project.bindings.find(b=>b.id===input.dataset.bindingLabel),value=input.value.trim();
    if(!b)return;
    if(!value||value.length>80||/[\u0000-\u001f\u007f]/.test(value)){notify('에셋 이름은 1~80자로 입력해 주세요.',true);render();return;}
    markHistory();b.label=value;render();return;
  }
  if (input.id==='selectedTile' && selected) { editMap(()=>replaceTile(selected!.x,selected!.row,input.value as Tile)); return; }
  if (input.dataset.stairRise) {
    const binding=project.bindings.find(b=>b.id===input.dataset.stairRise), value=Number(input.value);
    if (!binding) return;
    if (!Number.isFinite(value)||value<=0||value>1000) {notify('원본 계단 오름폭은 0보다 크고 1000m 이하로 입력해 주세요.',true);render();return;}
    markHistory();binding.stairNativeRise=value;render();return;
  }
  if (input.id==='selectedHeight') return setSelectedHeight(Number(input.value));
  if (input.id==='brushHeight') {
    const value = Number(input.value);
    if (!Number.isFinite(value) || value < -100 || value > 100) { notify('높이는 −100~100m로 입력해 주세요.',true); render(); return; }
    brushHeight=value; render(); return;
  }
  if (input.id==='rampDirection' || input.id==='rampRise') {
    const cell=selected;
    const ramp=cell && project.map.ramps.find(r=>r.x===cell.x&&r.row===cell.row);
    if (!ramp) return;
    const value=Number(input.value);
    if (!Number.isFinite(value) || (input.id==='rampRise' && (value<.25 || value>10)) || (input.id==='rampDirection' && ![0,90,180,270].includes(value))) { notify('계단 방향 또는 오름폭을 확인해 주세요.',true); render(); return; }
    editMap(()=>{if (input.id==='rampDirection') ramp.direction=value as 0|90|180|270;else ramp.rise=value;}); return;
  }
  if (input.id==='elevationStep' || input.id==='maxStepHeight') {
    const value=Number(input.value), isStep=input.id==='elevationStep';
    if (!Number.isFinite(value) || value < (isStep ? .25 : .05) || value > (isStep ? 10 : 1)) { notify('높이 설정이 허용 범위를 벗어났습니다.',true); render(); return; }
    if (isStep) { project.settings.elevationStep=value; dirty=true; }
    else { markHistory(); project.map.maxStepHeight=value; project.settings.maxStepHeight=value; }
    render(); return;
  }
  if (input.id === 'mapName') { if (input.value.trim()) { markHistory(); project.map.name = input.value.trim(); } render(); return; }
  if (input.id === 'width' || input.id === 'height') {
    const value = Number(input.value);
    if (!Number.isInteger(value) || value < 8 || value > 40) { notify('가로·세로 크기는 8~40 사이 정수로 입력해 주세요.', true); render(); return; }
    markHistory(); project.settings=setCustomRoomSize(project.settings,{[input.id]:value}); notify('사용자 지정 크기로 전환했습니다. 다음 AI 생성에 적용됩니다.'); render();return;
  }
  if (input.id === 'cellSize') {
    const value = Number(input.value);
    if (!Number.isFinite(value) || value < 0.25 || value > 10) { notify('셀 간격은 0.25~10m로 입력해 주세요.', true); render(); return; }
    markHistory(); project.settings=setCustomRoomSize(project.settings,{cellSize:value});render();return;
  }
  if(input.id==='currentCellSize'){const value=Number(input.value);if(!Number.isFinite(value)||value<.25||value>10){notify('셀 간격은 0.25~10m로 입력하세요.',true);render();return;}editMap(()=>{project.map.cellSize=value;});return;}
  if (input.dataset.binding) {
    const asset=assets.find(a=>a.guid===input.value), binding=project.bindings.find(b=>b.id===input.dataset.binding);
    if(!asset||!binding||binding.prefabGuid===asset.guid)return;
    const changed = structuredClone(binding);
    if(changed.prop){delete changed.prop.size;delete changed.prop.unitySets;}
    delete changed.bounds; delete changed.wallMount;
    changed.prefabGuid=asset.guid;changed.prefabPath=asset.path;
    const measured = applyImportedPropBounds(changed, importedPropCatalog);
    try {
      const checked = validateBindingEdit({ ...project, bindings: project.bindings.map(b=>b.id===binding.id?measured:b) });
      markHistory(); project.bindings = checked.bindings;
      if(['prop','decoration','vegetation','light'].includes(measured.role))notify(measured.bounds || measured.prop?.size ? '새 프리팹에 맞는 원본 크기를 자동 적용했습니다.' : '새 프리팹의 원본 크기와 벽 부착 기준점을 가져오거나 직접 설정해 주세요.');
    } catch (error) { notify(error instanceof Error ? error.message : String(error), true); }
    render();return;
  }
  if (input.dataset.transform || input.dataset.rotation) {
    const [id, group, axis] = (input.dataset.transform ?? input.dataset.rotation!).split(':');
    const binding = project.bindings.find(b => b.id === id);
    if(!binding)return;
    const value = Number(input.value);
    if (!Number.isFinite(value) || Math.abs(value) > 10000 || (group === 'scale' && value <= 0)) { notify('배율은 양수, 오프셋과 회전은 유효한 숫자로 입력해 주세요.', true); render(); return; }
    try {
      const changed = structuredClone(binding);
      if (input.dataset.rotation) changed.rotationY = value;
      else changed[group as 'scale' | 'offset'][axis as 'x'|'y'|'z'] = value;
      const checked = validateBindingEdit({ ...project, bindings: project.bindings.map(item => item.id === changed.id ? changed : item) });
      markHistory(); project.bindings = checked.bindings;
    } catch (error) { notify(error instanceof Error ? error.message : String(error), true); }
    render();
  }
});
window.addEventListener('keydown', event => {
  const target = event.target as HTMLElement;
  if (/INPUT|TEXTAREA|SELECT/.test(target.tagName) || document.querySelector('dialog[open]') || view === 'variants') return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); event.shiftKey ? redo() : undo(); }
});
root.addEventListener('keydown', event => {
  if ((event.target as HTMLElement).id === 'optionSearch' && event.key === 'Escape') { event.preventDefault(); clearOptionSearch(true); return; }
  const tab = (event.target as HTMLElement).closest<HTMLElement>('[data-create-tab]');
  if (!tab || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  const ids: CreateTab[] = ['basic', 'structure', 'props', 'game', 'advanced'], index = ids.indexOf(tab.dataset.createTab as CreateTab);
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? ids.length - 1 : (index + (event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1) + ids.length) % ids.length;
  event.preventDefault(); selectCreateTab(ids[next], true);
});
root.addEventListener('wheel', event => {
  const target = event.target as HTMLElement;
  if (target instanceof HTMLInputElement && target.type === 'number' && document.activeElement === target) target.blur();
}, { passive: true });
window.addEventListener('beforeunload', event => { if (dirty || busy || candidates.some(candidate => candidate.status === 'ready' && !savedCandidateIds.has(candidate.id))) { event.preventDefault(); event.returnValue = ''; } });
render();
if (api) {
  void refreshCodex();
  void refreshClaude();
  if (api.getAiPreferences) void api.getAiPreferences().then(value => { aiPrefs = value; updateCodexControls(); render(); }).catch(() => undefined);
void api.listRecoveries().then(value => { recoveries=value.filter(entry => entry.id !== recoveryId); if(recoveries.length)render(); }).catch(error=>notify(`복구 사본을 읽지 못했습니다: ${String(error)}`,true)); }
