/**
 * Tripo multiview slot order, shared by `/generation/multiview-to-model` (`inputs: [{front}, {left}, {back}, {right}]`)
 * and the 4-image `/models/texture` mode (`texture_prompt.images`, documented as front/left/back/right).
 *
 * Mapping decision (docs/TRIPO-CAPABILITIES.md, "뷰 키는 front/left/back/right"):
 * our direction originals are generated as the SUBJECT'S OWN sides (engine/graphics-native.ts I07 prompt:
 * "Front/back/left/right refer to the SUBJECT'S OWN sides, never the viewer's sides"), so the image of the
 * subject's own left flank goes to Tripo's `left` key unchanged. Tripo's public docs do not say whether `left`
 * is subject-relative or camera-relative; this was NOT verified with a paid request. If a real result shows
 * mirrored sides, swap `left`/`right` here only (one place) and update tests/tripo-multiview.test.ts.
 */
export const TRIPO_MULTIVIEW_ORDER = ['front', 'left', 'back', 'right'] as const;
export type TripoView = typeof TRIPO_MULTIVIEW_ORDER[number];

/** Our generated/selected direction (subject-relative) → Tripo view key. Identity today; see the note above. */
export const SUBJECT_VIEW_TO_TRIPO_KEY: Record<TripoView, TripoView> = { front: 'front', left: 'left', back: 'back', right: 'right' };

/** Builds the multiview-to-model `inputs` array from tokens already ordered as TRIPO_MULTIVIEW_ORDER (subject views). Missing slots are skipped. */
export function tripoMultiviewInputs(tokens: readonly (string | undefined)[]): Record<string, string>[] {
  return tokens.flatMap((token, index) => {
    const view = TRIPO_MULTIVIEW_ORDER[index];
    return token && view ? [{ [SUBJECT_VIEW_TO_TRIPO_KEY[view]]: token }] : [];
  });
}
