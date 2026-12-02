import { generationConditionIssues, parseGenerationSettings } from './features';
import { parseProjectFile, validateMap } from './map';
import { resolveGenerationSettings } from './room-presets';
import { analyzeLevelDesign } from './level-design';
import { assertManualConcept, conceptForRequest, conceptMode, parseConceptText } from './concepts';
import { wallMountGenerationIssues } from './wall-mount-diagnostics';
import { compositionGenerationIssues } from './composition-diagnostics';
import { compareGeometry, summarizeGeometry, variantGeometryKey } from './geometry-similarity';
import { spatialIntent, type ImageGenerationContext } from './spatial-intent';
import { fixRequestSettings, stripFixRequest } from './fix-request';
import type { AssetBinding, ConceptGenerationContext, GenerationSettings, GridMap, MapConcept, ProjectFile } from './types';

export { variantGeometryKey } from './geometry-similarity';

export type VariantStatus = 'waiting' | 'concept' | 'image' | 'extract' | 'layout' | 'ready' | 'error' | 'cancelled';
export interface MapVariant {
  id: string;
  /** Zero-based position in this batch. */
  index: number;
  label: string;
  status: VariantStatus;
  /** The human-readable brief, without structural variation instructions. */
  concept?: MapConcept;
  project?: ProjectFile;
  error?: string;
  warnings?: string[];
  /** Checks the AI result did not pass. The map can still be opened and fixed; it cannot be exported until then. */
  issues?: string[];
  /** The exact request behind a candidate with issues, so the AI can be asked to fix it. */
  request?: { settings: GenerationSettings; context: ImageGenerationContext };
}
export interface VariantDependencies {
  generateConcept?: (settings: GenerationSettings, catalog?: AssetBinding[], context?: ConceptGenerationContext) => Promise<string>;
  generateImage: (settings: GenerationSettings, catalog?: AssetBinding[], context?: ImageGenerationContext) => Promise<string>;
  /** The extraction service already applies the selected local feature layers. */
  extractLayout: (settings: GenerationSettings, image: string, catalog?: AssetBinding[]) => Promise<GridMap>;
  /** Direct generation also returns the completed local feature layers. */
  generateLayout?: (settings: GenerationSettings, catalog?: AssetBinding[], context?: ImageGenerationContext) => Promise<GridMap>;
  isCancelled: () => boolean;
  /** Every notification is an independent snapshot, safe for the UI to retain. */
  onUpdate?: (variants: MapVariant[]) => void;
}

function assertCount(count: number): void {
  if (!Number.isInteger(count) || count < 2 || count > 8) throw new Error('후보 개수는 2~8개의 정수로 입력하세요.');
}

/** Resolve once; structural suggestions belong only to the generation request context. */
export function variantSettings(settings: GenerationSettings, index: number, count: number): GenerationSettings {
  assertCount(count);
  if (!Number.isInteger(index) || index < 0 || index >= count) throw new Error('후보 번호가 생성 범위를 벗어났습니다.');
  return resolveGenerationSettings(parseGenerationSettings(structuredClone(settings)), index);
}

/** Generate sequentially without retries or mutations to the current project. */
export async function generateVariants(source: ProjectFile, count: number, deps: VariantDependencies): Promise<MapVariant[]> {
  assertCount(count);
  const snapshot = parseProjectFile(structuredClone(source));
  const automatic = conceptMode(snapshot.settings) === 'ai';
  if (!automatic) assertManualConcept(snapshot.settings);
  // Preflight every request before the first paid call; AI briefs are checked when they arrive.
  const baseSettings = structuredClone(snapshot.settings);
  if ((baseSettings.roomPreset || baseSettings.levelDesign) && baseSettings.seed === undefined) baseSettings.seed = crypto.getRandomValues(new Uint32Array(1))[0];
  // A new batch chooses each candidate afresh; extraction retries use its resolved request.
  if (baseSettings.roomPreset || baseSettings.levelDesign) baseSettings.sizeResolved = false;
  const resolved = Array.from({ length: count }, (_, index) => resolveGenerationSettings(parseGenerationSettings(structuredClone(baseSettings)), index));
  const requests = automatic ? [] : resolved;
  const batchId = crypto.randomUUID();
  const variants: MapVariant[] = resolved.map((_, index) => ({
    id: `variant_${batchId}_${index + 1}`, index, label: `${index + 1}번 · ${spatialIntent(resolved[index], index).label}`, status: 'waiting',
  }));
  const emit = () => deps.onUpdate?.(structuredClone(variants));
  const geometry = new Set<string>();
  const previousConcepts: string[] = [];
  const previousStructures: string[] = [];
  const acceptedMaps: { index: number; map: GridMap }[] = [];
  const cancelRemaining = (start: number) => {
    for (let index = start; index < variants.length; index++) if (variants[index].status !== 'ready' && variants[index].status !== 'error') {
      variants[index].status = 'cancelled'; delete variants[index].project; delete variants[index].error;
    }
    emit();
  };
  emit();
  for (let index = 0; index < variants.length; index++) {
    if (deps.isCancelled()) { cancelRemaining(index); break; }
    const variant = variants[index];
    try {
      let settings: GenerationSettings;
      if (automatic) {
        variant.status = 'concept'; emit();
        if (deps.isCancelled()) { cancelRemaining(index); break; }
        if (!deps.generateConcept) throw new Error('AI 컨셉 작성 기능을 사용할 수 없습니다. 앱을 다시 시작해 주세요.');
        const text = await deps.generateConcept({ ...structuredClone(resolved[index]), prompt: '' }, structuredClone(snapshot.bindings), {
          previousConcepts: [...previousConcepts], candidateIndex: index, candidateCount: count,
        });
        if (deps.isCancelled()) { cancelRemaining(index); break; }
        variant.concept = { source: 'ai', text: parseConceptText(text) };
        previousConcepts.push(variant.concept.text);
        emit();
        if (deps.isCancelled()) { cancelRemaining(index); break; }
        settings = conceptForRequest(resolved[index], variant.concept);
      } else {
        variant.concept = { source: 'manual', text: parseConceptText(snapshot.settings.prompt, 'manual') };
        settings = requests[index];
      }
      let image: string | undefined, generated: GridMap;
      const context: ImageGenerationContext = { candidateIndex: index, candidateCount: count, previousStructures: [...previousStructures] };
      if (settings.generationMethod === 'direct') {
        variant.status = 'layout'; emit();
        if (deps.isCancelled()) { cancelRemaining(index); break; }
        if (!deps.generateLayout) throw new Error('맵 직접 생성 기능을 사용할 수 없습니다. 앱을 다시 시작해 주세요.');
        generated = await deps.generateLayout(structuredClone(settings), structuredClone(snapshot.bindings), context);
      } else {
        variant.status = 'image'; emit();
        if (deps.isCancelled()) { cancelRemaining(index); break; }
        image = await deps.generateImage(structuredClone(settings), structuredClone(snapshot.bindings), context);
        if (deps.isCancelled()) { cancelRemaining(index); break; }
        variant.status = 'extract'; emit();
        if (deps.isCancelled()) { cancelRemaining(index); break; }
        generated = await deps.extractLayout(structuredClone(settings), image, structuredClone(snapshot.bindings));
      }
      if (deps.isCancelled()) { cancelRemaining(index); break; }
      const savedSettings = settings.roomPreset || settings.levelDesign ? { ...resolved[index], prompt: snapshot.settings.prompt } : structuredClone(snapshot.settings);
      const { project, issues, map } = evaluateCandidate(generated, settings, index, savedSettings, snapshot.bindings, image, variant.concept!);
      const key = variantGeometryKey(project.map);
      if (geometry.has(key)) throw new Error('앞서 생성한 후보와 지형이 같습니다. 중복 후보로 제외했으며 자동으로 다시 생성하지 않습니다.');
      geometry.add(key);
      const warnings = [...wallWarnings(map, settings, snapshot.bindings), ...similarityWarnings(acceptedMaps, map)];
      if (warnings.length) variant.warnings = warnings;
      acceptedMaps.push({ index, map: project.map });
      previousStructures.push(summarizeGeometry(project.map));
      if (issues.length) { variant.issues = issues; variant.request = { settings: structuredClone(settings), context: structuredClone(context) }; }
      variant.project = project; variant.status = 'ready';
    } catch (error) {
      if (deps.isCancelled()) { cancelRemaining(index); break; }
      variant.status = 'error'; variant.error = error instanceof Error ? error.message : String(error);
    }
    emit();
  }
  return structuredClone(variants);
}

/** Checks the request contract and lists missed checks; a missed check no longer throws the result away. */
function evaluateCandidate(generated: GridMap, settings: GenerationSettings, index: number, savedSettings: GenerationSettings, bindings: AssetBinding[], image: string | undefined, concept: MapConcept): { project: ProjectFile; issues: string[]; map: GridMap } {
  const map = structuredClone(generated);
  if (map.width !== settings.width || map.height !== settings.height || map.cellSize !== settings.cellSize || map.maxStepHeight !== settings.maxStepHeight)
    throw new Error('생성된 맵의 크기, 셀 간격 또는 이동 단차가 요청 조건과 다릅니다.');
  const issues = [...new Set([
    ...validateMap(map, bindings), ...generationConditionIssues(map, settings), ...(settings.levelDesign ? analyzeLevelDesign(map, settings).issues : []),
  ].filter(issue => issue.severity === 'error').map(issue => issue.message))];
  if (map.connections.length !== settings.connectionCount) issues.unshift(`연결문 수가 요청한 ${settings.connectionCount}개와 다른 ${map.connections.length}개입니다.`);
  map.name = `${index + 1}번 후보 - ${map.name}`.slice(0, 80).replace(/[. ]+$/, '');
  const project = parseProjectFile({ formatVersion: 1, map, settings: structuredClone(savedSettings), bindings: structuredClone(bindings), ...(image === undefined ? {} : { blueprintDataUrl: image }), concept: structuredClone(concept) });
  return { project, issues, map };
}
function wallWarnings(map: GridMap, settings: GenerationSettings, bindings: AssetBinding[]): string[] {
  return [...wallMountGenerationIssues(map, settings, bindings), ...compositionGenerationIssues(map, settings, bindings)].map(issue => issue.message);
}
function similarityWarnings(others: readonly { index: number; map: GridMap }[], map: GridMap): string[] {
  return others.flatMap(previous => {
    const similarity = compareGeometry(previous.map, map);
    return similarity.similar ? [`${previous.index + 1}번 후보와 구조가 비슷합니다 (윤곽 ${Math.round(similarity.silhouetteSimilarity * 100)}%, ${similarity.matchingRelationships.join('·')} 유사). 후보는 유지하며 자동으로 다시 생성하지 않습니다.`] : [];
  });
}

export interface VariantFixDependencies {
  generateImage: VariantDependencies['generateImage'];
  extractLayout: VariantDependencies['extractLayout'];
  generateLayout?: VariantDependencies['generateLayout'];
  isCancelled: () => boolean;
  onStatus?: (status: 'image' | 'extract' | 'layout') => void;
}

export const canFixVariant = (variant: MapVariant): boolean => variant.status === 'ready' && !!variant.project && !!variant.issues?.length && !!variant.request;

/**
 * Re-runs one candidate's original request (direct layout, or image then extraction) with its failed
 * checks appended to the brief. Returns the replacement candidate (same id and place), or undefined
 * when cancelled. Errors are thrown so the original candidate can be kept.
 */
export async function fixVariant(variant: MapVariant, others: readonly MapVariant[], deps: VariantFixDependencies): Promise<MapVariant | undefined> {
  if (!canFixVariant(variant)) throw new Error('고칠 검사 결과가 있는 완성 후보만 AI에게 고쳐 달라고 할 수 있습니다.');
  const source = structuredClone(variant), original = source.project!;
  const request = { ...structuredClone(source.request!.settings), prompt: stripFixRequest(source.request!.settings.prompt) };
  const settings = fixRequestSettings(request, source.issues!);
  const bindings = original.bindings, context = structuredClone(source.request!.context);
  let image: string | undefined, generated: GridMap;
  if (deps.isCancelled()) return undefined;
  if (settings.generationMethod === 'direct') {
    if (!deps.generateLayout) throw new Error('맵 직접 생성 기능을 사용할 수 없습니다. 앱을 다시 시작해 주세요.');
    deps.onStatus?.('layout');
    generated = await deps.generateLayout(structuredClone(settings), structuredClone(bindings), structuredClone(context));
  } else {
    deps.onStatus?.('image');
    image = await deps.generateImage(structuredClone(settings), structuredClone(bindings), structuredClone(context));
    if (deps.isCancelled()) return undefined;
    deps.onStatus?.('extract');
    generated = await deps.extractLayout(structuredClone(settings), image, structuredClone(bindings));
  }
  if (deps.isCancelled()) return undefined;
  const { project, issues, map } = evaluateCandidate(generated, settings, source.index, original.settings, bindings, image, source.concept ?? original.concept!);
  const rest = others.filter(other => other.id !== source.id && other.status === 'ready' && other.project);
  const key = variantGeometryKey(project.map);
  if (rest.some(other => variantGeometryKey(other.project!.map) === key)) throw new Error('고친 결과가 다른 후보와 지형이 같습니다. 원래 후보를 그대로 두었습니다.');
  const warnings = [...wallWarnings(map, settings, bindings), ...similarityWarnings(rest.map(other => ({ index: other.index, map: other.project!.map })), map)];
  const next: MapVariant = { id: source.id, index: source.index, label: source.label, status: 'ready', ...(source.concept ? { concept: source.concept } : {}), project };
  if (warnings.length) next.warnings = warnings;
  if (issues.length) { next.issues = issues; next.request = { settings: request, context }; }
  return next;
}
