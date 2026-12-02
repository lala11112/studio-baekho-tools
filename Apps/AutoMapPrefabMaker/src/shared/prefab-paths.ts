import type { AssetBinding, GridMap, PrefabAsset } from './types';

/**
 * Unity keeps a prefab's GUID when it is moved, so the GUID identifies it and the path only says where it is now.
 * Brings registered prefabs and the wall pieces placed from them to the paths of the latest scan.
 * Prefabs that are missing from the scan are left as they are, so the export still asks for them.
 */
export function followMovedPrefabs(map: GridMap, bindings: readonly AssetBinding[], assets: readonly PrefabAsset[]): { map: GridMap; bindings: AssetBinding[]; moved: string[] } {
  const scanned = new Map(assets.map(asset => [asset.guid.toLowerCase(), asset.path]));
  const moved: string[] = [], paths = new Map<string, { from: string; to: string }>();
  const nextBindings = bindings.map(binding => {
    const guid = binding.prefabGuid.toLowerCase(), path = guid ? scanned.get(guid) : undefined;
    if (!path || path === binding.prefabPath) return binding;
    moved.push(binding.label);
    paths.set(guid, { from: binding.prefabPath, to: path });
    return { ...binding, prefabPath: path };
  });
  if (!moved.length) return { map, bindings: [...bindings], moved };
  const byId = new Map(bindings.map(binding => [binding.id, binding.prefabGuid.toLowerCase()]));
  const nextMap = structuredClone(map);
  for (const fixture of nextMap.fixtures ?? []) {
    const reference = fixture.wall?.bindingReference;
    if (!reference?.prefabPath) continue;
    const change = paths.get((reference.prefabGuid ?? byId.get(fixture.bindingId ?? '') ?? '').toLowerCase());
    if (change && reference.prefabPath === change.from) reference.prefabPath = change.to;
  }
  return { map: nextMap, bindings: nextBindings, moved };
}
