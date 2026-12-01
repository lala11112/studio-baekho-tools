import type { AssetVersion, GraphicsTask, GraphicsWorkspace } from './graphics';
import { importedModelSourceProblem, retargetSlots, requiresPartSourcePreparation, requiresPartSpaceRestoration } from './graphics';
import { creationPartForTask, creationStages, creationTaskId, creationSelectionProblem, isBiologicalSubject, stageForTask, type CreationSpec, type CreationStage } from './graphics-creation';
import { getGraphicsCompatibility } from './graphics-lineage';
import { graphicsDeliveryCompatibility, graphicsDeliveryPlan } from './graphics-delivery';
import { graphicsAstraTasks } from './graphics-catalog';
import { graphicsInputSupportProblem } from './graphics-input-support';
import { normalizePhysicalSize } from './graphics-size';

export type JourneyFocus = { stage: CreationStage; partId?: string; clipName?: string; candidateVersionId?: string; taskId?: string; taskOverride?: string };
export type JourneyTarget = JourneyAction['target'];
export type JourneyStatus = 'ready' | 'missing' | 'review' | 'running' | 'approval' | 'blocked' | 'skipped' | 'complete';
export type JourneyAction = { intent: 'navigate' | 'review' | 'accept' | 'prepare' | 'approve' | 'recover' | 'stop'; label: string; reason: string; target: { stage: CreationStage; partId?: string; clipName?: string; versionId?: string; taskId?: string } };
export type JourneyStage = { id: CreationStage; label: string; status: JourneyStatus; optional: boolean; reason: string; gate: JourneyGate; badge: string };
/** One way out of a blocked step: move to the step that makes the missing thing, or import it. */
export type JourneyGateFix = { label: string; kind: 'navigate'; target: JourneyTarget } | { label: string; kind: 'import'; role: 'design' | 'model' | 'rig' | 'animation' };
/** Whether a step can be worked on now. Closed steps stay clickable; they say why in words and offer fixes. */
export type JourneyGate = { open: boolean; need?: string; reason?: string; fixes: JourneyGateFix[] };
type GateRule = { need: string; reason: string; satisfiedBy: string[]; fixes: JourneyGateFix[]; partsReason?: string; partsFixes?: JourneyGateFix[]; alsoOpen?: { taskIds: string[]; satisfiedBy: string[] }[] };
const toModel: JourneyGateFix = { label: '모델 단계로', kind: 'navigate', target: { stage: 'model' } };
const importModel: JourneyGateFix = { label: '모델 가져오기', kind: 'import', role: 'model' };
const toAssembly: JourneyGateFix = { label: '조립 단계로', kind: 'navigate', target: { stage: 'assembly' } };
/**
 * 단계 요구 조건 표 — the single source of truth for what each step needs before it can run.
 * The step bar badge, the panel's blocked card and the pinned primary button all read this.
 * Order is free otherwise: optional steps never block later ones (e.g. model → Unity without rig).
 * `satisfiedBy` lists accepted keys (`role:slot`, `*` = any slot) where any one is enough.
 */
export const journeyStageRequirements: Record<CreationStage, { optional: boolean; gate?: GateRule }> = {
  design: { optional: false },
  model: { optional: false },
  surface: { optional: true, gate: { need: '모델', reason: '재질을 만들려면 모델이 필요해요', satisfiedBy: ['model:*', 'material:*'], fixes: [toModel, importModel] } },
  assembly: { optional: true, gate: { need: '모델', reason: '조립·수정하려면 모델이 필요해요', satisfiedBy: ['model:*', 'material:*'], fixes: [toModel, importModel] } },
  rig: { optional: true, gate: { need: '모델', reason: '리깅하려면 모델이 필요해요', satisfiedBy: ['model:main', 'rig:main'], fixes: [toModel, importModel],
    partsReason: '리깅하려면 파트를 조립한 전체 모델이 필요해요', partsFixes: [toAssembly, importModel] } },
  animation: { optional: true, gate: { need: '리그', reason: '애니메이션을 만들려면 리그가 필요해요', satisfiedBy: ['rig:main', 'animation:*', 'motion-reference:*'],
    fixes: [{ label: '리깅 단계로', kind: 'navigate', target: { stage: 'rig' } }, { label: '리그 가져오기', kind: 'import', role: 'rig' }],
    // 측면 이미지(N01)는 모델만, 동작 영상(N02)은 이미지만 있으면 만들 수 있다.
    alsoOpen: [{ taskIds: ['N01'], satisfiedBy: ['model:main'] }, { taskIds: ['N02'], satisfiedBy: ['design:*'] }] } },
  unity: { optional: false, gate: { need: '모델', reason: 'Unity로 보내려면 모델이 필요해요', satisfiedBy: ['model:main', 'rig:main', 'material:main'], fixes: [toModel, importModel],
    partsReason: 'Unity로 보내려면 파트를 조립한 전체 모델이 필요해요', partsFixes: [toAssembly, importModel] } },
};

/** Stage-level gate from the requirement table. Task-level checks (exact inputs, formats) stay in getJourneyReadiness. */
export function journeyStageGate(workspace: GraphicsWorkspace, objectId: string, draft: CreationSpec, stage: CreationStage): JourneyGate {
  const rule = journeyStageRequirements[stage].gate;
  if (!rule) return { open: true, fixes: [] };
  const object = workspace.objects.find(o => o.id === objectId);
  const has = (pattern: string) => Object.entries(object?.accepted ?? {}).some(([key, versionId]) => {
    const [role, slot] = pattern.split(':'), separator = key.indexOf(':'), keyRole = key.slice(0, separator), keySlot = key.slice(separator + 1);
    if (keyRole !== role || slot !== '*' && keySlot !== slot) return false;
    const version = workspace.versions.find(v => v.id === versionId);
    return !!version && version.objectId === objectId && version.role === keyRole && version.slot === keySlot;
  });
  const taskId = creationTaskId(draft, stage);
  if (stage === 'unity' && object) { if (!graphicsDeliveryPlan(object, workspace.versions, taskId).problem) return { open: true, fixes: [] }; }
  else if (rule.satisfiedBy.some(has)) return { open: true, fixes: [] };
  if (rule.alsoOpen?.some(extra => extra.taskIds.includes(taskId) && extra.satisfiedBy.some(has))) return { open: true, fixes: [] };
  const fileExport = stage === 'unity' && taskId === 'X04';
  // model:main is missing here, so any accepted model means part models that still need assembling.
  const parts = !!rule.partsReason && (has('model:*') || has('material:*'));
  const reason = parts ? rule.partsReason! : fileExport ? '파일로 내보내려면 모델이 필요해요' : rule.reason;
  return { open: false, need: parts ? '조립' : rule.need, reason, fixes: parts ? rule.partsFixes! : rule.fixes };
}

/** The short word under each step in the step bar. Same rules as the panel: 사용 중 · 건너뜀 · 선택 사항 · ○○ 필요. */
export function journeyStageBadge(stages: Pick<JourneyStage, 'id' | 'status' | 'optional' | 'gate'>[], index: number): string {
  const stage = stages[index];
  const laterDone = stages.slice(index + 1).some(s => s.status === 'complete');
  switch (stage.status) {
    case 'running': return '진행 중';
    case 'approval': case 'blocked': return '확인 필요';
    case 'review': return '결과 확인';
    case 'complete': return '사용 중';
  }
  if (!stage.gate.open) return `${stage.gate.need} 필요`;
  if (stage.status === 'skipped' || stage.optional) return laterDone || stage.status === 'skipped' && stage.id === 'design' ? '건너뜀' : '선택 사항';
  return '';
}

/** Where 건너뛰기 goes: the next step that is required or can run now. Navigation only. */
export function journeySkipTarget(stages: Pick<JourneyStage, 'id' | 'optional' | 'gate'>[], stage: CreationStage): JourneyTarget | undefined {
  const index = stages.findIndex(s => s.id === stage);
  if (index < 0 || !stages[index].optional) return undefined;
  const next = stages.slice(index + 1).find(s => !s.optional || s.gate.open);
  return next ? { stage: next.id } : undefined;
}
export type JourneyAcceptedInput = { key: string; versionId: string; version?: AssetVersion };
export type JourneyReadiness = { inputs: JourneyAcceptedInput[]; problems: { reason: string; target: JourneyTarget }[] };
export type JourneyPart = { id: string; label: string; modelVersionId?: string; designVersionId?: string; surfaceVersionId?: string; uvVersionId?: string; textureVersionId?: string; status: JourneyStatus; reason: string };
export type GraphicsJourney = {
  stages: JourneyStage[]; acceptedInputs: JourneyAcceptedInput[]; parts: JourneyPart[];
  task?: GraphicsTask; review?: { version: AssetVersion; accepted: boolean; adoptable: boolean; reason: string };
  primaryAction: JourneyAction; secondaryActions: JourneyAction[]; compatibilityIssues: string[];
  delivery?: GraphicsWorkspace['deliveries'][number];
  suggestedNext?: JourneyTarget; readinessProblems: { reason: string; target: JourneyTarget }[]; inputReadiness: JourneyReadiness;
  /** 건너뛰기 target for an optional step without a result in use. */
  skipTarget?: JourneyTarget;
  /** True when Unity 전달 / 파일 내보내기 can be reached directly from this step (a model is in use). */
  deliveryShortcut: boolean;
};

/** Same exact-shape ancestry rules used by the coordinator's M08 frozen inputs. */
function partModelSelection(workspace:GraphicsWorkspace,objectId:string,partId:string,after?:AssetVersion){
  const object=workspace.objects.find(o=>o.id===objectId),slot='part-'+partId;
  const selected=(role:'model'|'material')=>workspace.versions.find(v=>v.id===(after?.role===role&&after.slot===slot?after.id:object?.accepted[role+':'+slot])&&v.objectId===objectId&&v.slot===slot&&v.role===role);
  const model=selected('model'),material=selected('material');
  const descends=(v:AssetVersion,wanted:string,materialOnly:boolean,seen=new Set<string>()):boolean=>{
    if(v.id===wanted)return true;
    if(seen.has(v.id)||v.objectId!==objectId||v.slot!==slot||!['model','material'].includes(v.role)||materialOnly&&v.role==='model')return false;
    const next=new Set(seen);next.add(v.id);
    return v.sourceVersionIds.some(id=>{const source=workspace.versions.find(s=>s.id===id);return !!source&&descends(source,wanted,materialOnly,next);});
  };
  let effective=model,conflict=false;
  if(model&&material&&!descends(model,material.id,false)){if(descends(material,model.id,true))effective=material;else{effective=undefined;conflict=true;}}
  const capabilities=effective?journeySurfaceCapabilities(workspace,effective):{};
  return {model,material,effective,conflict,capabilities,surface:capabilities.textureVersionId?effective:undefined};
}

/** Shared read-only prerequisites for the guided route. Native/file checks remain coordinator-owned. */
export function getJourneyReadiness(workspace: GraphicsWorkspace, objectId: string, draft: CreationSpec, focus: JourneyFocus): JourneyReadiness {
  const object=workspace.objects.find(o=>o.id===objectId), taskId=focus.taskOverride || creationTaskId(draft,focus.stage);
  if(taskId==='LOCAL_PLANAR_INSPECT'||taskId==='LOCAL_PLANAR_REPAIR') {
    const task=workspace.tasks.find(t=>t.objectId===objectId&&t.id===focus.taskId&&t.taskId===taskId);
    const sourceId=task?.inputVersionIds[0]??task?.planarSelection?.versionId;
    const source=workspace.versions.find(v=>v.objectId===objectId&&v.id===sourceId);
    return {inputs:source?[{key:`model:${source.slot}`,versionId:source.id,version:source}]:[],problems:source?(importedModelSourceProblem(source)?[{reason:importedModelSourceProblem(source)!,target:{stage:'model'}}]:[]):[{reason:'고정된 모델의 경계 검사 화면에서 진행하세요.',target:{stage:'model'}}]};
  }
  const part=creationPartForTask({...draft,activePartId:focus.partId ?? draft.activePartId},taskId);
  const slot=part ? `part-${part.id}` : 'main';
  const problems: JourneyReadiness['problems']=[], inputs: JourneyAcceptedInput[]=[];
  const target=(stage: CreationStage): JourneyTarget=>({stage,partId:part?.id,clipName:focus.clipName});
  const requireInput=(role: string, inputSlot: string, stage: CreationStage, reason: string, optional=false)=>{
    const key=`${role}:${inputSlot}`, versionId=object?.accepted[key];
    const version=workspace.versions.find(v=>v.id===versionId && v.objectId===objectId && v.role===role && v.slot===inputSlot);
    if(versionId) inputs.push({key,versionId,version});
    if(!version && !optional) problems.push({reason,target:target(stage)});
  };
  const selectionProblem=!focus.taskOverride || focus.taskOverride===creationTaskId(draft,focus.stage) ? creationSelectionProblem(draft,focus.stage) : undefined;
  if(selectionProblem) problems.push({reason:selectionProblem,target:target(focus.stage)});
  if(!object) problems.push({reason:'오브젝트를 선택하세요.',target:target('design')});
  const explicitInput=(id: unknown, stage: CreationStage, reason: string, imageOnly=false, roles?: string[], requiredSlot?: string)=>{
    const version=workspace.versions.find(v=>v.id===id && v.objectId===objectId && (!roles || roles.includes(v.role)) && (!requiredSlot || v.slot===requiredSlot));
    if(version && (!imageOnly || version.files.some(f=>/\.(png|jpe?g|webp)$/i.test(f.path)))) inputs.push({key:`${version.role}:${version.slot}`,versionId:version.id,version});
    else problems.push({reason,target:target(stage)});
  };
  if(focus.stage==='design') {
    if(taskId==='I08') requireInput('design','main','design','전체 디자인을 먼저 채택하세요.');
    else if(['I03','I05','I07'].includes(taskId)) requireInput('design',slot,'design','사용할 이미지를 먼저 채택하세요.');
    else if(['I01','I02','I06'].includes(taskId)) {
      const refs=object?.references.map(r=>workspace.versions.find(v=>v.id===r.versionId)).filter((v):v is AssetVersion=>!!v) ?? [];
      for(const version of refs) inputs.push({key:`reference:${version.id}`,versionId:version.id,version});
      if(taskId!=='I01' && !refs.length) problems.push({reason:'참고 자료를 먼저 연결하세요.',target:target('design')});
    }
  } else if(focus.stage==='model') {
    const values=draft.stageSettings.model?.values;
    if(taskId!=='M03' && taskId!=='M02') requireInput('design',slot,'design','사용할 이미지 버전을 먼저 채택하세요.');
    if(taskId==='M02' || taskId==='M15' && values?.inputMode==='multiview') {
      const ids=['front','left','back','right'].map(direction=>values?.[`${direction}VersionId`]);
      for(const [i,id] of ids.entries()) explicitInput(id,'design',`${['front','left','back','right'][i]} 방향 원본을 지정하세요.`,true,['design'],slot);
      if(new Set(ids).size!==4) problems.push({reason:'멀티뷰는 네 방향의 서로 다른 원본이 필요합니다.',target:target('design')});
    }
  } else if(focus.stage==='surface') {
    requireInput('model',slot,'model','UV·재질에 사용할 모델을 먼저 채택하세요.');
    if(taskId==='T03' && draft.stageSettings.surface?.values.textureReference!=='text') requireInput('design',slot,'design','이 파트의 디자인을 채택하거나 설명만 사용을 선택하세요.',!part);
  } else if(focus.stage==='assembly') {
    if(taskId==='M08') {
      const parts=draft.parts.filter(p=>p.enabled);
      if(parts.length<2) problems.push({reason:'조립할 파트를 두 개 이상 설정하세요.',target:target('model')});
      for(const p of parts) {
        requireInput('model',`part-${p.id}`,'model',`${p.label} 모델을 먼저 채택하세요.`);
        const selected=inputs.find(i=>i.key===`model:part-${p.id}`),selection=partModelSelection(workspace,objectId,p.id);
        if(selection.conflict)problems.push({reason:`${p.label}의 채택 재질이 현재 모델과 다른 형상을 참조합니다.`,target:{stage:'surface',partId:p.id}});
        else if(selected&&selection.effective&&selection.effective.id!==selected.versionId)Object.assign(selected,{key:`material:part-${p.id}`,versionId:selection.effective.id,version:selection.effective});
      }
      requireInput('design','main','design','전체 디자인을 확인하세요.',true);
    } else if(taskId==='M09' || taskId==='M05' && draft.stageSettings.assembly?.values.editSourceMode==='candidate') explicitInput(draft.stageSettings.assembly?.values.sourceVersionId,'assembly','수정할 모델 후보를 결과 화면에서 선택하세요.',false,['model','material'],part ? slot : undefined);
    else requireInput('model',slot,'model','사용할 모델을 먼저 채택하세요.');
  } else if(focus.stage==='rig') requireInput(taskId==='R03'?'rig':'model','main',taskId==='R03'?'rig':'model','사용할 모델 또는 리그를 먼저 채택하세요.');
  else if(focus.stage==='unity') {
    // Same plan the engine freezes: rig > textured whole model > model > material (2D: image). Order is free.
    const plan=object?graphicsDeliveryPlan(object,workspace.versions,taskId):undefined;
    if(!plan||plan.problem) problems.push({reason:plan?.problem??'오브젝트를 선택하세요.',target:target('model')});
    else for(const version of plan.versions) inputs.push({key:`${version.role}:${version.slot}`,versionId:version.id,version});
  }
  else if(focus.stage==='animation') {
    if(['N04','N05','N10'].includes(taskId)) requireInput('rig','main','rig','사용할 리그를 먼저 채택하세요.');
    if(taskId==='N06') requireInput('animation',focus.clipName ?? String(draft.stageSettings.animation?.values.clipName ?? 'Idle'),'animation','수정할 애니메이션을 먼저 채택하세요.');
    if(taskId==='N04') requireInput('motion-reference',focus.clipName ?? String(draft.stageSettings.animation?.values.clipName ?? 'Idle'),'animation','이 동작의 참조 영상을 먼저 채택하세요.');
    if(taskId==='N10') {
      const values=draft.stageSettings.animation?.values;
      explicitInput(values?.retargetMotionVersionId,'animation','옮길 동작 파일을 가져오세요.',false,['design'],retargetSlots.motion);
      if(values?.retargetReferenceVersionId) explicitInput(values.retargetReferenceVersionId,'animation','기준 캐릭터 파일을 다시 선택하세요.',false,['design'],retargetSlots.reference);
    }
    if(taskId==='N01') {
      const rig=workspace.versions.find(v=>v.id===object?.accepted['rig:main'] && v.role==='rig');
      requireInput(rig?'rig':'model','main',rig?'rig':'model','측면을 렌더할 모델 또는 리그를 먼저 채택하세요.');
    }
    if(taskId==='N02') explicitInput(draft.stageSettings.animation?.values.motionSourceVersionId,'animation','동작 영상에 사용할 원본 이미지를 선택하세요.',true);
  }
  const formatProblem = inputs.length ? graphicsInputSupportProblem(taskId, inputs.flatMap(input => input.version ? [input.version] : []), object?.kind) : undefined;
  if (formatProblem) problems.push({ reason: formatProblem, target: target(focus.stage) });
  if(['A05','X04'].includes(taskId)){
    const hasAuto=(v:AssetVersion,seen=new Set<string>()):boolean=>{if(seen.has(v.id))return false;seen.add(v.id);return !!v.autoRig||v.sourceVersionIds.some(id=>{const source=workspace.versions.find(s=>s.id===id&&s.objectId===objectId);return !!source&&hasAuto(source,seen);});};
    const autoSource=inputs.find(input=>input.version&&hasAuto(input.version))?.version;
    if(autoSource){
      let reason:string|undefined;
      if(taskId==='A05')reason='자동 리그의 크기·피벗 보정은 아직 지원하지 않습니다. 모델 단계에서 크기·피벗을 먼저 맞춘 뒤 리깅하세요.';
      else if(!autoSource.autoRig)reason='자동 리그 수정본의 검증된 FBX가 없습니다. 해당 수정본을 다시 검사·내보내세요.';
      else if(draft.stageSettings.unity?.values.exportFormat==='glb')reason='자동 리그 GLB는 진단용입니다. 검증된 리그를 유지하려면 FBX 또는 FBX+GLB를 선택하세요.';
      else {try{const size=normalizePhysicalSize(draft.physicalSize),values=draft.stageSettings.unity?.values??{};if(size.mode!=='keep'||size.pivot!=='keep'||Number(values.scale??1)!==1||String(values.pivot??'keep')!=='keep')reason='자동 리그는 크기·피벗 변경 없이 검증된 파일 그대로 내보냅니다. 모델 단계에서 크기를 먼저 맞추세요.';}catch(error){reason=error instanceof Error?error.message:String(error);}}
      if(reason)problems.push({reason,target:target(focus.stage)});
    }
  }
  if(focus.stage==='animation' && object) for(const reason of getGraphicsCompatibility(object,workspace.versions)) problems.push({reason,target:target(focus.stage)});
  if(focus.stage==='unity'&&taskId==='X05' && object) for(const reason of graphicsDeliveryCompatibility(object,workspace.versions)) problems.push({reason,target:target(focus.stage)});
  if(['I05','I07','M15'].includes(taskId) || graphicsAstraTasks.has(taskId) && !['M08','M15'].includes(taskId)) {
    for(const ref of object?.references ?? []) {
      const version=workspace.versions.find(v=>v.id===ref.versionId);
      if(version && (['I05','I07','M15'].includes(taskId) || version.role!=='motion-reference')) inputs.push({key:`reference:${version.id}`,versionId:version.id,version});
    }
  }
  for(const input of inputs){const problem=input.version && importedModelSourceProblem(input.version);if(problem && !problems.some(p=>p.reason===problem))problems.push({reason:problem,target:target(focus.stage)});}
  return {inputs:[...new Map(inputs.map(input=>[input.versionId,input])).values()],problems};
}

export function journeyMotionEnabled(draft: CreationSpec, stage: 'rig' | 'animation'): boolean {
  const flag=draft.stageSettings[stage]?.values.enabled;
  if(typeof flag==='boolean') return flag;
  const rigType=draft.stageSettings.rig?.values.rigType;
  return isBiologicalSubject(draft.subject) || typeof rigType==='string' && rigType!=='' && rigType!=='none';
}

/** Capabilities belong to the accepted branch, never the newest unrelated task. */
export function journeySurfaceCapabilities(workspace: GraphicsWorkspace, version: AssetVersion): { uvVersionId?: string; textureVersionId?: string } {
  const result: { uvVersionId?: string; textureVersionId?: string } = {}, seen = new Set<string>();
  const visit = (v: AssetVersion) => {
    if (seen.has(v.id)) return;
    seen.add(v.id);
    const producer = workspace.tasks.find(t => t.objectId === v.objectId && t.outputVersionIds.includes(v.id));
    if (producer && ['T01','T02'].includes(producer.taskId)) result.uvVersionId ??= v.id;
    if (producer && ['T03','T05'].includes(producer.taskId)) result.textureVersionId ??= v.id;
    for (const id of v.sourceVersionIds) { const source = workspace.versions.find(s => s.id === id && s.objectId === v.objectId && s.slot === v.slot); if (source) visit(source); }
  };
  visit(version); return result;
}

/** A navigation suggestion only; calling this never accepts a result or modifies the draft. */
export function nextAfterAccept(workspace: GraphicsWorkspace, objectId: string, draft: CreationSpec, version: AssetVersion): JourneyTarget {
  const partId = version.slot.startsWith('part-') ? version.slot.slice(5) : undefined;
  const enabled = (stage: 'rig' | 'animation') => journeyMotionEnabled(draft,stage);
  if (version.role === 'design') return {stage:'model',partId};
  if (version.role === 'motion-reference') return {stage:'animation',clipName:version.slot};
  if (version.role === 'animation') return {stage:'unity'};
  if (version.role === 'rig') return {stage:enabled('animation') ? 'animation' : 'unity'};
  if (['model','material'].includes(version.role)) {
    if (draft.attributes.composition === 'parts' && partId) {
      const selection=partModelSelection(workspace,objectId,partId,version);
      if(!selection.model)return {stage:'model',partId};
      if(selection.conflict||!selection.surface)return {stage:'surface',partId};
      const next=draft.parts.filter(p=>p.enabled&&p.id!==partId).find(p=>{const state=partModelSelection(workspace,objectId,p.id);return !state.model||state.conflict||!state.surface;});
      if(next)return {stage:partModelSelection(workspace,objectId,next.id).model?'surface':'model',partId:next.id};
      return {stage:'assembly'};
    }
    const surface=journeySurfaceCapabilities(workspace,version);
    if(!surface.textureVersionId)return {stage:'surface',partId};
    return {stage:enabled('rig')?'rig':'unity'};
  }
  return {stage:'unity'};
}

/** Guidance only. The coordinator remains the authority for validation, preparation and atomic adoption. */
export function deriveJourney(workspace: GraphicsWorkspace, objectId: string, draft: CreationSpec, focus: JourneyFocus): GraphicsJourney {
  if(draft.attributes.composition==='parts') {
    const part=creationPartForTask({...draft,activePartId:focus.partId ?? draft.activePartId},focus.taskOverride || creationTaskId(draft,focus.stage));
    focus={...focus,partId:part?.id};
  }
  const object = workspace.objects.find(item => item.id === objectId);
  const versions = workspace.versions.filter(item => item.objectId === objectId);
  const byId = new Map(versions.map(item => [item.id, item]));
  const acceptedInputs = Object.entries(object?.accepted ?? {}).map(([key, versionId]) => ({ key, versionId, version: byId.get(versionId) }));
  const accepted = (key: string) => {
    const version=acceptedInputs.find(item => item.key === key)?.version, separator=key.indexOf(':');
    return version?.role===key.slice(0,separator) && version.slot===key.slice(separator+1) ? version : undefined;
  };
  const tasks = workspace.tasks.filter(item => item.objectId === objectId);
  const unityTaskId=focus.stage==='unity' && focus.taskOverride ? focus.taskOverride : creationTaskId(draft,'unity');
  const fileMode=unityTaskId==='X04';
  const isFileExport=(v:AssetVersion)=>tasks.some(t=>t.taskId==='X04' && t.outputVersionIds.includes(v.id));
  const newest = (items: GraphicsTask[]) => [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.updatedAt.localeCompare(a.updatedAt))[0];
  const scoped = tasks.filter(item => (item.taskId!=='LOCAL_PLANAR_INSPECT'||focus.taskOverride==='LOCAL_PLANAR_INSPECT'||focus.taskId===item.id) && stageForTask(item.taskId) === focus.stage && (!focus.taskOverride || item.taskId===focus.taskOverride) && (focus.stage!=='unity' || item.taskId===unityTaskId) && (!focus.partId || item.settings.partId === focus.partId || item.inputVersionIds.some(id=>byId.get(id)?.slot===`part-${focus.partId}`)) && (!focus.clipName || item.settings.clipName === focus.clipName));
  const task = (focus.taskId ? tasks.find(item => item.id === focus.taskId && (focus.stage!=='unity'||item.taskId===unityTaskId)) : undefined) ?? newest(scoped);
  // The automatic boundary inspection is background work: it is only the focus when the user opened it.
  const active = newest(tasks.filter(item => (item.taskId!=='LOCAL_PLANAR_INSPECT'||focus.taskOverride==='LOCAL_PLANAR_INSPECT'||focus.taskId===item.id) && ['running', 'awaiting_approval', 'submission_unknown'].includes(item.status)));
  const selectedTask = active ?? task;
  const matchesPart = (v: AssetVersion | undefined): v is AssetVersion => !!v && (!focus.partId || v.slot === `part-${focus.partId}`) &&
    (focus.stage === 'design' ? v.role === 'design' : ['model','surface','assembly'].includes(focus.stage) ? ['model','material'].includes(v.role) : focus.stage === 'animation' ? ['animation','motion-reference'].includes(v.role) : focus.stage === 'rig' ? v.role === 'rig' : fileMode ? isFileExport(v) : v.role === 'unity');
  const candidate = task?.taskId==='LOCAL_PLANAR_INSPECT'?undefined:focus.candidateVersionId ? [byId.get(focus.candidateVersionId)].find(matchesPart) :
    (task?.outputVersionIds.map(id => byId.get(id)).find(matchesPart) ??
      newest(scoped.filter(item => item.status === 'review'))?.outputVersionIds.map(id => byId.get(id)).find(matchesPart));
  const compatibilityIssues = object ? graphicsDeliveryCompatibility(object, workspace.versions) : ['오브젝트를 선택하세요.'];
  const descendsFromSurface = (version: AssetVersion): boolean => !!journeySurfaceCapabilities(workspace,version).textureVersionId;
  const parts: JourneyPart[] = draft.attributes.composition === 'parts' ? draft.parts.filter(p => p.enabled).map(p => {
    const selection=partModelSelection(workspace,objectId,p.id),model=selection.model,design=accepted(`design:part-${p.id}`),surface=selection.surface;
    return {id:p.id,label:p.label,modelVersionId:model?.id,designVersionId:design?.id,surfaceVersionId:surface?.id,...selection.capabilities,
      status:!model?'missing':selection.conflict?'blocked':surface?'complete':'ready',reason:!model?'채택한 파트 모델이 필요합니다.':selection.conflict?'채택 재질이 현재 파트 모델과 다른 형상을 참조합니다.':surface?'채택한 파트의 재질 작업 이력이 있습니다.':'채택한 파트로 UV·재질을 준비할 수 있습니다.'};
  }) : [];
  const model = accepted('model:main'), rig = accepted('rig:main');
  const delivery = fileMode ? undefined : [...workspace.deliveries].filter(item => item.objectId === objectId).sort((a,b) => b.createdAt.localeCompare(a.createdAt))[0];
  const deliveryReadiness=getJourneyReadiness(workspace,objectId,draft,{stage:'unity',taskOverride:unityTaskId});
  const deliveryInputs=deliveryReadiness.inputs;
  const fileExport=newest(tasks.filter(t=>{
    if(!fileMode||t.taskId!=='X04'||t.status!=='review'||!deliveryInputs.length||deliveryReadiness.problems.length)return false;
    const ids=deliveryInputs.map(i=>i.versionId);
    if(JSON.stringify(t.inputVersionIds)!==JSON.stringify(ids) && !(ids.length===1&&t.outputVersionIds.includes(ids[0])))return false;
    const values=draft.stageSettings.unity?.values??{};
    if(['exportFormat','scale','pivot'].some(key=>(t.settings[key]??({exportFormat:'both',scale:1,pivot:'keep'}[key as 'exportFormat'|'scale'|'pivot']))!==(values[key]??({exportFormat:'both',scale:1,pivot:'keep'}[key as 'exportFormat'|'scale'|'pivot']))))return false;
    try{if(JSON.stringify(normalizePhysicalSize(t.settings.physicalSize))!==JSON.stringify(normalizePhysicalSize(draft.physicalSize)))return false;}catch{return false;}
    const format=String(t.settings.exportFormat??'both'),required=['.blend',...(format!=='fbx'?['.glb']:[]),...(format!=='glb'?['.fbx']:[])];
    return t.outputVersionIds.some(id=>{const v=byId.get(id);return !!v&&v.provenance.jobId===t.id&&JSON.stringify(v.sourceVersionIds)===JSON.stringify(t.inputVersionIds)&&required.every(ext=>v.files.some(f=>{
      if(!f.path.toLowerCase().endsWith(ext)||f.bytes<=0)return false;if(f.kind!=='preview')return true;
      const parent=v.autoRig?.derivedFromVersionId?byId.get(v.autoRig.derivedFromVersionId):undefined;
      return ext==='.glb'&&f.path.endsWith('/diagnostic.glb')&&!!parent?.autoRig&&JSON.stringify(v.sourceVersionIds)===JSON.stringify([parent.id])&&parent.files.some(source=>/\.glb$/i.test(source.path)&&(source.kind!=='preview'||source.path.endsWith('/diagnostic.glb')&&!!parent.autoRig?.derivedFromVersionId)&&source.sha256===f.sha256&&source.bytes===f.bytes);
    }));});
  }));
  const enabled = (stage: 'rig' | 'animation') => draft.stageSettings[stage]?.values.enabled ?? (journeyMotionEnabled(draft,stage) ||
    !!accepted(stage === 'rig' ? 'rig:main' : `animation:${focus.clipName ?? 'Idle'}`));
  const stages: JourneyStage[] = creationStages.map(stage => {
    const optional = journeyStageRequirements[stage.id].optional, gate = journeyStageGate(workspace, objectId, draft, stage.id);
    const done = stage.id === 'design' ? !!accepted('design:main') || !!parts.length && parts.every(p => p.designVersionId) :
      stage.id === 'model' ? !!model || !!parts.length && parts.every(p => p.modelVersionId) :
      stage.id === 'surface' ? !!parts.length ? parts.every(p => p.surfaceVersionId) : !!model && (descendsFromSurface(model) || !!accepted('material:main') && accepted('material:main')!.sourceVersionIds.includes(model.id) && descendsFromSurface(accepted('material:main')!)) :
      stage.id === 'assembly' ? tasks.some(t => t.taskId === 'M08' && t.outputVersionIds.includes(model?.id ?? '')) :
      stage.id === 'rig' ? !!rig : stage.id === 'animation' ? !!accepted(`animation:${focus.clipName ?? 'Idle'}`) : fileMode ? !!fileExport : delivery?.status === 'imported' && !!deliveryInputs.length && deliveryInputs.every(input=>!!input.version && delivery.versionIds.includes(input.versionId)) && (!workspace.target || workspace.target.fingerprint === delivery.profileFingerprint);
    const skipped = (stage.id === 'rig' || stage.id === 'animation') && !enabled(stage.id) || stage.id === 'design' && !accepted('design:main') && !!model;
    return { ...stage, optional, gate, badge: '', status: skipped ? 'skipped' : done ? 'complete' : 'missing', reason: skipped ? '정적 오브젝트는 생략할 수 있습니다.' : done ? stage.id==='unity'&&fileMode ? '선택한 입력과 설정의 파일 내보내기가 완료됐습니다.' : '채택한 결과가 있습니다.' : stage.id === 'unity' && delivery?.files.length ? '파일이 준비되었습니다. Unity 가져오기 완료는 아직 확인되지 않았습니다.' : '이 단계의 결과를 준비하세요.' };
  });
  const target = { stage: focus.stage, partId: focus.partId, clipName: focus.clipName };
  const action = (intent: JourneyAction['intent'], label: string, reason: string, extra: Partial<JourneyAction['target']> = {}): JourneyAction => ({ intent, label, reason, target: { ...target, ...extra } });
  let primaryAction = action('prepare', focus.stage==='unity'&&fileMode?'파일 내보내기 준비':'이 단계 준비', '실행 전에 입력과 예상 비용을 확인합니다.');
  const secondaryActions: JourneyAction[] = [];
  let review: GraphicsJourney['review'];
  if (candidate) {
    const isAccepted = acceptedInputs.some(item => item.versionId === candidate.id);
    const needsRestore = requiresPartSpaceRestoration(workspace, candidate) || requiresPartSourcePreparation(workspace, candidate);
    const fileReview=focus.stage==='unity'&&fileMode&&isFileExport(candidate);
    const adoptable = !fileReview && (!candidate.contact || candidate.contact.status === 'repaired');
    review = { version: candidate, accepted: isAccepted, adoptable: adoptable && !needsRestore && !importedModelSourceProblem(candidate), reason: fileReview ? '파일 내보내기 결과입니다. 저장된 파일을 확인하세요.' : importedModelSourceProblem(candidate) ?? (needsRestore ? '원본 좌표·편집용 파일 복원이 먼저 필요합니다.' : !adoptable ? '접합 진단은 채택할 모델이 아닙니다.' : isAccepted ? '현재 채택한 결과입니다.' : '결과를 확인한 후 채택하세요.') };
    primaryAction = fileReview ? action('review','내보낸 파일 확인',review.reason,{taskId:task?.id,versionId:candidate.id}) : isAccepted ? action('navigate', '다음 단계 보기', review.reason, nextAfterAccept(workspace,objectId,draft,candidate)) :
      needsRestore ? action('recover', '원본 기준으로 복원', review.reason, { versionId: candidate.id }) :
      action('review', '결과 확인', review.reason, { versionId: candidate.id });
    if (review.adoptable && !isAccepted) secondaryActions.push(action('accept', candidate.contact ? '조립과 파트 채택' : '이 결과 채택', '확인한 결과만 명시적으로 채택합니다.', { versionId: candidate.id }));
  }
  const readiness=getJourneyReadiness(workspace,objectId,draft,focus);
  if (!candidate && readiness.problems.length) primaryAction=action('navigate','입력 확인',readiness.problems[0].reason,readiness.problems[0].target);
  if (selectedTask && ['running', 'awaiting_approval', 'submission_unknown'].includes(selectedTask.status)) {
    secondaryActions.length = 0;
    const stage = stageForTask(selectedTask.taskId), extra = { stage, taskId: selectedTask.id };
    if (selectedTask.status === 'submission_unknown') primaryAction = action('review', '제출 상태 확인', '제출 여부가 불확실합니다. 같은 작업을 다시 실행하지 마세요.', extra);
    else if (selectedTask.runtimeApproval) primaryAction = action('approve', '실행 중 요청 확인', '작업 도구의 권한·질문에 답변이 필요합니다.', extra);
    else if (selectedTask.status === 'awaiting_approval') primaryAction = action('approve', '입력과 비용 확인', '준비된 작업의 정확한 입력과 비용을 확인한 후 실행을 승인하세요.', extra);
    else primaryAction = selectedTask.taskId === 'LOCAL_PLANAR_INSPECT'
      ? action('review', '검사 진행 상황', '모델의 열린 부분을 로컬에서 검사합니다. 추가 서비스 비용·제작용 GPT 사용은 없습니다.', extra)
      : selectedTask.taskId === 'X05'
      ? workspace.deliveries.some(delivery => delivery.id === selectedTask.deliveryId && delivery.objectId === objectId && delivery.status === 'queued')
        ? action('review', 'Unity 가져오기 대기', '전달 파일은 준비됐습니다. 연결된 Unity Editor가 요청을 처리하면 결과를 표시합니다. Play Mode는 실행하지 않습니다.', extra)
        : action('review', 'Unity 전달 준비 상황', '선택한 원본을 검사하고 Unity 전달 파일을 준비합니다.', extra)
      : action('review', '진행 상황 보기', '현재 작업이 진행 중입니다.', extra);
    if (selectedTask.status !== 'submission_unknown') secondaryActions.push(action('stop', '작업 중단', '현재 작업의 중단을 요청합니다.', extra));
    const row = stages.find(s => s.id === stage)!;
    row.status = selectedTask.status === 'submission_unknown' ? 'blocked' : selectedTask.runtimeApproval || selectedTask.status === 'awaiting_approval' ? 'approval' : 'running'; row.reason = primaryAction.reason;
  } else if(task?.taskId==='LOCAL_PLANAR_INSPECT') {
    primaryAction=action('review','경계 검사 기록 확인','검사는 채택할 모델을 만들지 않습니다. 원본 모델의 경계 검사 화면에서 결과를 확인하세요.',{stage:'model',taskId:task.id});
    secondaryActions.length=0;
  } else if (task && ['failed', 'cancelled'].includes(task.status) && !candidate) primaryAction = action('review', '작업 기록 확인', '실패·취소 기록을 확인하세요. 자동으로 다시 실행하지 않습니다.', { taskId: task.id });
  if (review && !active) { const row = stages.find(s => s.id === focus.stage)!; if(focus.stage==='unity'&&fileMode&&isFileExport(review.version)){row.status=fileExport?'complete':'review';row.reason=review.reason;} else if (!review.accepted) { row.status = review.adoptable ? 'review' : 'blocked'; row.reason = review.reason; } }
  // A closed step never offers a run it cannot do: the primary button becomes the first fix from the requirement table.
  const focusGate = stages.find(s => s.id === focus.stage)!.gate;
  if (!active && !candidate && !focusGate.open && ['prepare', 'navigate'].includes(primaryAction.intent) && focusGate.fixes[0]?.kind === 'navigate')
    primaryAction = action('navigate', focusGate.fixes[0].label, focusGate.reason ?? '', { ...focusGate.fixes[0].target, partId: undefined, clipName: undefined });
  stages.forEach((row, index) => { row.badge = journeyStageBadge(stages, index); });
  if (!active && !candidate && primaryAction.intent === 'prepare') primaryAction.target.taskId = focus.taskOverride || creationTaskId(draft, focus.stage);
  const readinessProblems = readiness.problems;
  const nextPart = parts.find(p => !p.modelVersionId || !p.surfaceVersionId);
  const suggestedNext: JourneyTarget = candidate ? nextAfterAccept(workspace,objectId,draft,candidate) : nextPart ? { stage: nextPart.modelVersionId ? 'surface' : 'model', partId: nextPart.id } : model ? nextAfterAccept(workspace,objectId,draft,model) : {stage:accepted('design:main')?'model':'design'};
  if (!active && model && !importedModelSourceProblem(model) && !enabled('rig') && (fileMode||!compatibilityIssues.length) && focus.stage !== 'unity') secondaryActions.push(action('navigate',fileMode?'파일 내보내기 준비':'Unity 전달 준비',fileMode?'채택한 모델을 파일로 내보낼 수 있습니다.':'채택한 모델을 그대로 전달할 수 있습니다.',{stage:'unity',partId:undefined,versionId:undefined}));
  const inputReadiness:JourneyReadiness=active ? {inputs:active.inputVersionIds.map(versionId=>{
    const version=workspace.versions.find(v=>v.id===versionId);
    return {key:version?`${version.role}:${version.slot}`:`task-input:${versionId}`,versionId,version};
  }),problems:[]} : readiness;
  const skipTarget = !active && stages.find(s => s.id === focus.stage)?.status !== 'complete' ? journeySkipTarget(stages, focus.stage) : undefined;
  const deliveryShortcut = !active && focus.stage !== 'unity' && stages.find(s => s.id === 'unity')!.gate.open;
  return { stages, acceptedInputs, parts, task: selectedTask, review, primaryAction, secondaryActions, compatibilityIssues, delivery, suggestedNext, readinessProblems, inputReadiness, skipTarget, deliveryShortcut };
}
