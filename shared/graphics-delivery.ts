import type { AssetVersion, GraphicsObject, GraphicsRole } from './graphics';
import { getGraphicsCompatibility } from './graphics-lineage';

/**
 * What A05 (크기·피벗), X04 (파일 내보내기) and X05 (Unity로 보내기) use, from whatever
 * is adopted, in any order. Shared by the engine (which rejects with `problem`) and the UI.
 *
 * Base: adopted rig:main > textured whole model (material:main built on model:main) >
 * model:main > material:main. 2D sprite/UI Unity delivery may use design:main.
 * Only a whole model (or the 2D image) is required; clips need the rig.
 */
export type GraphicsDeliveryPlan = {
  versions: AssetVersion[];
  /** Short Korean notes on what is left out (shown on the approval card). */
  notes: string[];
  /** Adopted clips not sent because no rig is adopted. */
  withoutRigClips: string[];
  /** Set when delivery is impossible: what is missing and what to do. */
  problem?: string;
};

export function graphicsDeliveryPlan(object: GraphicsObject, versions: AssetVersion[], taskId: 'A05' | 'X04' | 'X05' | string): GraphicsDeliveryPlan {
  const main = (role: GraphicsRole) => {
    const id = object.accepted[`${role}:main`];
    return id === undefined ? undefined : versions.find(v => v.id === id && v.objectId === object.id && v.role === role && v.slot === 'main');
  };
  const descends = (version: AssetVersion, ancestorId: string, seen = new Set<string>()): boolean => {
    if (version.id === ancestorId) return true;
    if (seen.has(version.id)) return false;
    seen.add(version.id);
    return version.sourceVersionIds.some(id => {
      const parent = versions.find(v => v.id === id && v.objectId === object.id);
      return !!parent && descends(parent, ancestorId, seen);
    });
  };
  const notes: string[] = [];
  const rig = main('rig'), model = main('model'), material = main('material'), design = main('design');
  let whole = model ?? material;
  if (model && material && !rig) {
    if (descends(material, model.id)) whole = material;
    else if (!descends(model, material.id)) notes.push(`사용 중인 재질 ‘${material.label}’은 지금 모델과 다른 모델에서 만들어져 빼고 모델만 보내요.`);
  }
  const twoD = object.kind === 'sprite' || object.kind === 'ui';
  const base = rig ?? whole ?? (twoD && taskId === 'X05' ? design : undefined);
  if (!base) {
    const what = taskId === 'X05' ? 'Unity로 보내려면' : taskId === 'X04' ? '파일로 내보내려면' : '크기·피벗을 맞추려면';
    const partsOnly = Object.keys(object.accepted).some(key => /^(model|material):part-/.test(key));
    const problem = twoD && taskId === 'X05' ? `${what} 사용 중인 이미지나 모델이 필요해요. 이미지를 만들거나 가져오세요.`
      : partsOnly ? `${what} 전체 모델이 필요해요. 파츠를 조립하거나 전체 모델을 가져오세요.`
      : `${what} 사용 중인 모델이 필요해요. ${design ? '이미지만으로는 안 돼요. ' : ''}모델을 만들거나 가져오세요.`;
    return { versions: [], notes, withoutRigClips: [], problem };
  }
  const selected = [base];
  const withoutRigClips: string[] = [];
  if (taskId === 'X05') {
    for (const [key, id] of Object.entries(object.accepted).filter(([key]) => key.startsWith('animation:'))) {
      const clip = versions.find(v => v.id === id && v.objectId === object.id);
      if (!clip) return { versions: [], notes, withoutRigClips: [], problem: `사용 중인 동작 ‘${key.slice(10)}’의 기록을 찾을 수 없어요. 그 동작의 사용을 취소한 뒤 다시 보내세요.` };
      if (rig) selected.push(clip); else withoutRigClips.push(key.slice(10));
    }
    if (withoutRigClips.length) notes.push(`리그가 없어 동작 ${withoutRigClips.length}개(${withoutRigClips.join(', ')})는 빼고 정적 모델로 보내요. 동작을 넣으려면 리깅된 모델을 사용하세요.`);
  }
  if (!rig && object.kind === 'character' && taskId !== 'A05') notes.push('리그 없이 정적 메시로 보내요. 움직이게 하려면 리깅한 뒤 다시 보내세요.');
  return { versions: selected, notes, withoutRigClips };
}

/** Lineage check of what IS adopted. Clips left out of a rig-less static delivery are not checked. */
export function graphicsDeliveryCompatibility(object: GraphicsObject, versions: AssetVersion[]): string[] {
  const byId = new Map(versions.map(v => [v.id, v]));
  // An imported original has no recorded ancestry, so lineage cannot prove or disprove it.
  // Imported rigs carry their own mesh (the model is not sent with them), and imported
  // clips are checked exactly in Blender when combined (bones, hierarchy, bind pose, FPS).
  const importedRoot = (id: string | undefined) => { const v = id ? byId.get(id) : undefined; return !!v && v.provenance.type === 'import' && !v.sourceVersionIds.length; };
  const hasRig = !!object.accepted['rig:main'];
  const accepted = Object.fromEntries(Object.entries(object.accepted).filter(([key, id]) =>
    key.startsWith('animation:') ? hasRig && !importedRoot(id)
      : key === 'model:main' ? !(hasRig && importedRoot(object.accepted['rig:main']))
      : true));
  return getGraphicsCompatibility({ ...object, accepted }, versions);
}
