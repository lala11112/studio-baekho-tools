/**
 * Prompt-text slimming for NEW worker requests. These helpers only choose which frozen settings are
 * repeated inside the prompt text. They never change task.settings, task identities, request hashes or
 * dispatch records, so already-dispatched tasks keep their exact meaning.
 */
type Settings = Record<string, unknown>;

/** Keys an image worker can act on. Everything else is already expressed by the instruction or candidate IDs. */
const imageKeys = new Set(['subject', 'direction', 'framing', 'pose', 'background', 'perspective', 'margin', 'equipmentOutput', 'partId', 'partLabel', 'multiview']);
const imagePrefixes = ['attr.', 'lock.'];

export function imagePromptSettings(settings: Settings): Settings {
  return Object.fromEntries(Object.entries(settings).filter(([key, value]) =>
    value !== '' && value !== undefined && (imageKeys.has(key) || imagePrefixes.some(prefix => key.startsWith(prefix)))));
}

/**
 * Keys that never help a Blender/Astra author: duplicated free text (already in USER REQUEST), route choices,
 * provider-only (Tripo) options, image-only layout choices, candidate bookkeeping stated separately in the
 * prompt, and local-preset-only knobs (symmetry/scale apply only to M04).
 */
const astraDropped = new Set([
  'freeInstruction', 'requestedParts', 'imageSchedule', 'count', 'variationSeed', 'candidateIndex',
  'designMode', 'modelMethod', 'inputMode', 'surfaceOperation', 'assemblyMode', 'animationMode', 'deliveryMode',
  'model', 'textureMode', 'textureSize', 'textureReference', 'uvMode', 'textureVersion',
  'direction', 'framing', 'pose', 'background', 'perspective', 'margin', 'multiview', 'viewFront', 'viewBack', 'viewLeft', 'viewRight',
  'symmetry', 'scale',
  'projectStyle', // stated once as the PROJECT ART DIRECTION line
]);

export function astraPromptSettings(settings: Settings): Settings {
  return Object.fromEntries(Object.entries(settings).filter(([key, value]) => value !== '' && value !== undefined && !astraDropped.has(key)));
}
