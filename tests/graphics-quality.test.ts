import test from 'node:test';
import assert from 'node:assert/strict';
import {
  changeCreationDesignMode, changeCreationSubject, compileCreation, creationForSubject, creationInstructionUse, creationOptions, creationSettings,
  creationSubjectHints, creationSubjects, defaultCreation, designImagePlan, effectiveCreation, multiviewTextureReferenceIds, optionAppliesToSubject,
  DEFAULT_TEXTURE_SIZE, LEGACY_TEXTURE_SIZE, type CreationValues,
} from '../shared/graphics-creation';
import { estimateTripoCredits, tripoUnitCredits } from '../shared/graphics-cost';
import { checkModelInputImage } from '../shared/graphics-image-check';
import { TRIPO_MULTIVIEW_ORDER, tripoMultiviewInputs } from '../shared/tripo-multiview';
import { astraPromptSettings, imagePromptSettings } from '../engine/graphics-prompt-settings';
import { expectedImageViews } from '../engine/graphics-native';
import type { GraphicsObject } from '../shared/graphics';

const make = (subject: string): GraphicsObject => ({ id: 'o', name: 'Fixture', kind: creationSubjects.find(s => s.id === subject)!.kind, createdAt: '', instruction: '', settings: {}, selectedTasks: [], accepted: {}, references: [], creation: creationForSubject(subject) });
const newSubjects = ['monster', 'dragon', 'robot', 'spirit', 'undead', 'bird', 'aquatic', 'insect', 'vehicle', 'instrument', 'item', 'light', 'helmet', 'shoes', 'staff', 'crystal', 'mushroom'];

test('every subject compiles valid image, image→model and text→model requests with subject hints in English', () => {
  for (const { id, legacy } of creationSubjects) {
    if (legacy) continue;
    const o = make(id);
    o.creation!.instruction = '측면에 작은 파란 장식';
    const image = compileCreation(o, 'I01'), model = compileCreation(o, 'M01'), text = compileCreation(o, 'M03');
    for (const compiled of [image, model, text]) { assert.equal(compiled.settings.subject, id); assert.match(compiled.instruction, /파란 장식/); }
    const hint = creationSubjectHints[id];
    if (hint) {
      assert.match(hint, /^[\x20-\x7E]+$/, `${id} hint must be short ASCII English`);
      assert(hint.length <= 120, `${id} hint is short`);
      assert(image.instruction.includes(`subject hint: ${hint}`));
      assert(text.instruction.includes(hint));
      assert(!model.instruction.includes(hint), 'image→model has no prompt; hint is not added there');
    }
    const biological = creationSubjects.find(s => s.id === id)!.group === 'living';
    assert.equal(image.settings.pose, id === 'human' ? 'a' : biological ? 'natural' : undefined, `${id} pose`);
    assert.equal(image.settings.framing, 'full');
  }
  for (const id of newSubjects) assert(creationSubjectHints[id], `${id} has a prompt hint`);
});

test('new subjects get sensible option sets without mislabeled type defaults', () => {
  const applies = (option: string, subject: string) => optionAppliesToSubject(creationOptions.find(o => o.id === option)!, subject);
  for (const id of ['monster', 'dragon', 'robot', 'spirit', 'undead']) assert(applies('body', id) && applies('tail', id), id);
  assert(!applies('covering', 'robot') && !applies('ears', 'robot'));
  for (const id of ['bird', 'aquatic', 'insect']) { assert(!applies('bodyStructure', id)); assert(!applies('ears', id)); assert(applies('tail', id) || id === 'insect'); }
  assert(!applies('wings', 'aquatic') && applies('wings', 'bird'));
  for (const id of ['vehicle', 'instrument', 'item', 'light']) {
    assert(!applies('propType', id) && applies('shape', id), id);
    assert.equal(compileCreation(make(id), 'I01').settings['attr.propType'], undefined);
  }
  assert(applies('propType', 'furniture') && applies('propType', 'prop'));
  assert(!applies('equipmentType', 'helmet') && applies('equipmentType', 'shoes') && applies('fit', 'helmet'));
  assert.equal(make('helmet').creation!.attributes.equipmentType, undefined);
  assert(!applies('mineral', 'crystal') && applies('cracks', 'crystal'));
  assert(!applies('plantType', 'mushroom') && !applies('foliage', 'mushroom') && applies('plantType', 'tree'));
  assert(applies('buildingType', 'roof'));
  assert(!applies('face', 'robot') && !applies('hair', 'monster'));
});

test('aquatic defaults to a side view only when newly chosen; switching away restores the untouched default', () => {
  assert.equal(make('aquatic').creation!.stageSettings.design!.values.direction, 'left');
  assert.match(compileCreation(make('aquatic'), 'I01').instruction, /대상 자체의 왼쪽 측면/);
  const fish = changeCreationSubject(creationForSubject('animal'), 'aquatic');
  assert.equal(fish.stageSettings.design!.values.direction, 'left');
  assert.equal(changeCreationSubject(fish, 'bird').stageSettings.design!.values.direction, 'front');
  fish.stageSettings.design!.values.direction = 'diagonal';
  assert.equal(changeCreationSubject(fish, 'bird').stageSettings.design!.values.direction, 'diagonal');
});

test('texture size defaults to 2K for new specs and never rewrites saved or legacy 4K objects', () => {
  assert.equal(DEFAULT_TEXTURE_SIZE, 2048);
  assert.equal(defaultCreation('prop').stageSettings.surface!.values.textureSize, 2048);
  assert.equal(creationSettings(make('rock'), 'surface').textureSize, 2048);
  const legacy: GraphicsObject = { ...make('rock'), creation: undefined, settings: {} };
  assert.equal(effectiveCreation(legacy).stageSettings.surface!.values.textureSize, LEGACY_TEXTURE_SIZE);
  assert.equal(creationSettings({ ...legacy, settings: { textureSize: 2048 } }, 'surface').textureSize, 2048);
  const older = make('rock'); delete older.creation!.stageSettings.surface!.values.textureSize;
  const before = structuredClone(older);
  assert.equal(creationSettings(older, 'surface').textureSize, 4096);
  assert.deepEqual(older, before);
  const saved = make('rock'); saved.creation!.stageSettings.surface!.values.textureSize = 4096;
  assert.equal(creationSettings(saved, 'surface').textureSize, 4096);
});

test('multiview count is per direction: switching starts at one and the total matches the native worker', () => {
  const spec = creationForSubject('human');
  assert.equal(spec.stageSettings.design!.values.count, 2);
  const multi = changeCreationDesignMode(spec, 'multiview');
  assert.equal(multi.stageSettings.design!.values.count, 1);
  assert.equal(spec.stageSettings.design!.values.count, 2, 'input spec is not mutated');
  multi.stageSettings.design!.values.count = 2;
  assert.equal(changeCreationDesignMode(multi, 'multiview').stageSettings.design!.values.count, 2, 're-selecting keeps the user count');
  assert.equal(changeCreationDesignMode(multi, 'new').stageSettings.design!.values.count, 2);
  for (const settings of [{ count: 1 }, { count: 2 }, { count: 2, viewBack: false }, { count: 3, viewLeft: false, viewRight: false }] as CreationValues[]) {
    const plan = designImagePlan('I07', settings);
    assert.equal(plan.total, expectedImageViews({ taskId: 'I07', settings } as never).length);
  }
  assert.deepEqual(designImagePlan('I07', { count: 1 }), { directions: ['front', 'back', 'left', 'right'], perDirection: 1, total: 4 });
  assert.equal(designImagePlan('I01', { count: 3 }).total, 3);
});

test('routes that never send the instruction are marked; text-only texture still uses it', () => {
  for (const taskId of ['M01', 'M02', 'T01']) assert.equal(creationInstructionUse(taskId, {}).used, false);
  assert.match(creationInstructionUse('M01', {}).note!, /지시문을 쓰지 않아요/);
  assert.equal(creationInstructionUse('T03', { textureReference: 'auto' }).used, false);
  assert.equal(creationInstructionUse('T03', { textureReference: 'text' }).used, true);
  for (const taskId of ['I01', 'M03', 'M15', 'M05', 'R01', 'N05']) assert.equal(creationInstructionUse(taskId, {}).used, true);
});

test('local-preset symmetry/scale are only sent to M04', () => {
  const o = make('box');
  o.creation!.stageSettings.model!.values.inputMode = 'image';
  for (const taskId of ['M01', 'M03', 'M15']) {
    const settings = compileCreation(o, taskId).settings;
    assert.equal(settings.symmetry, undefined, taskId); assert.equal(settings.scale, undefined, taskId);
  }
  const local = compileCreation(o, 'M04').settings;
  assert.equal(local.symmetry, true); assert.equal(local.scale, 1);
  assert.equal(compileCreation(o, 'X05').settings.scale, 1, 'Unity delivery scale is untouched');
});

test('estimated Tripo credits mirror the hardcoded quote units and are labelled 예상', () => {
  assert.equal(tripoUnitCredits('M01', { model: 'P2-20260801' }), 100);
  assert.equal(tripoUnitCredits('M01', { model: 'P1-20260311' }), 40);
  assert.equal(tripoUnitCredits('M03', { model: 'P1-20260311' }), 30);
  assert.equal(tripoUnitCredits('M01', { model: 'v3.1-20260211', quad: true }), 25);
  assert.equal(tripoUnitCredits('M03', { model: 'v3.1-20260211', quad: false }), 10);
  assert.equal(tripoUnitCredits('T03', { textureSize: 2048 }), 10);
  assert.equal(tripoUnitCredits('T03', { textureSize: 4096 }), 20);
  assert.equal(tripoUnitCredits('T03', { textureSize: 8192 }), 30);
  assert.equal(tripoUnitCredits('T03', { textureSize: 1024 }), undefined);
  assert.deepEqual(estimateTripoCredits('M01', { count: 2 }), { unit: 100, count: 2, total: 200, label: '예상 200 크레딧 (100 × 2)' });
  assert.equal(estimateTripoCredits('T01', { count: 3 })!.total, 20);
  assert.equal(estimateTripoCredits('M04', {}), undefined);
  assert.equal(estimateTripoCredits('I01', {}), undefined);
  assert.match(estimateTripoCredits('T03', creationSettings(make('rock'), 'surface'))!.label, /^예상 10 크레딧$/);
});

test('multiview mapping: subject-relative originals go to Tripo front/left/back/right unchanged', () => {
  assert.deepEqual([...TRIPO_MULTIVIEW_ORDER], ['front', 'left', 'back', 'right']);
  assert.deepEqual(tripoMultiviewInputs(['F', 'L', 'B', 'R']), [{ front: 'F' }, { left: 'L' }, { back: 'B' }, { right: 'R' }]);
  assert.deepEqual(tripoMultiviewInputs(['F', undefined, 'B']), [{ front: 'F' }, { back: 'B' }]);
  const spec = creationForSubject('human');
  assert.equal(multiviewTextureReferenceIds(spec), undefined);
  Object.assign(spec.stageSettings.model!.values, { frontVersionId: 'f', leftVersionId: 'l', backVersionId: 'b', rightVersionId: 'r' });
  assert.deepEqual(multiviewTextureReferenceIds(spec), ['f', 'l', 'b', 'r']);
});

test('prompt text carries only task-relevant settings; the frozen settings object is untouched', () => {
  const image = compileCreation(make('robot'), 'I01').settings, before = structuredClone(image);
  const slim = imagePromptSettings(image);
  assert.equal(slim.subject, 'robot'); assert.equal(slim.pose, 'natural'); assert.equal(slim['attr.style'], 'stylized');
  for (const key of ['freeInstruction', 'requestedParts', 'imageSchedule', 'count', 'viewFront', 'designMode']) assert.equal(slim[key], undefined, key);
  assert.deepEqual(image, before);
  const astra = astraPromptSettings({ ...compileCreation(make('box'), 'M15').settings, variationSeed: 's', rigEars: true, editMeshIds: '["a"]' });
  for (const key of ['freeInstruction', 'model', 'modelMethod', 'count', 'variationSeed', 'symmetry']) assert.equal(astra[key], undefined, key);
  for (const key of ['faceLimit', 'quad', 'subject', 'rigEars', 'editMeshIds']) assert.notEqual(astra[key], undefined, key);
});

const canvas = (width: number, height: number, paint: (x: number, y: number) => [number, number, number, number]) => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(paint(x, y), (y * width + x) * 4);
  return { width, height, data };
};
const disc = (cx: number, cy: number, r: number) => (x: number, y: number) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;

test('model input pre-check flags background, cropping, size and unusable files without blocking good images', () => {
  const inside = disc(512, 512, 300);
  assert.deepEqual(checkModelInputImage(canvas(1024, 1024, (x, y) => inside(x, y) ? [200, 30, 30, 255] : [0, 0, 0, 0])), { level: 'ok', background: 'transparent', issues: [] });
  assert.deepEqual(checkModelInputImage(canvas(1024, 1024, (x, y) => inside(x, y) ? [20, 20, 160, 255] : [245, 245, 245, 255])), { level: 'ok', background: 'solid', issues: [] });
  const cropped = disc(512, 980, 400);
  const cut = checkModelInputImage(canvas(1024, 1024, (x, y) => cropped(x, y) ? [20, 20, 160, 255] : [245, 245, 245, 255]));
  assert.equal(cut.level, 'warn'); assert.match(cut.issues.map(i => i.message).join(), /아래 가장자리에서 잘렸어요/);
  const busy = checkModelInputImage(canvas(1024, 1024, (x, y) => [(x * 7) % 256, (y * 13) % 256, ((x + y) * 5) % 256, 255]));
  assert.equal(busy.background, 'busy'); assert(busy.issues.some(i => i.code === 'busy-background'));
  const tiny = disc(512, 512, 60);
  assert(checkModelInputImage(canvas(1024, 1024, (x, y) => tiny(x, y) ? [0, 0, 0, 255] : [0, 0, 0, 0])).issues.some(i => i.code === 'tiny-subject'));
  const small = disc(150, 150, 90);
  assert(checkModelInputImage(canvas(300, 300, (x, y) => small(x, y) ? [0, 0, 0, 255] : [0, 0, 0, 0])).issues.some(i => i.code === 'low-resolution'));
  assert(checkModelInputImage(canvas(512, 512, () => [0, 0, 0, 0])).issues.some(i => i.code === 'no-subject'));
  assert.equal(checkModelInputImage({ width: 0, height: 0, data: [] }).level, 'unusable');
});

test('project style guide: new specs follow its style, requests freeze it and prompts get one art-direction line', async () => {
  const { projectArtDirectionLine, projectStyleSnapshot, differsFromProjectStyle, projectGenreOptions, projectPaletteOptions, projectStyleOptions } = await import('../shared/graphics-creation');
  assert.deepEqual(projectGenreOptions.map(o => o.value), ['fantasy', 'scifi', 'modern', 'historical', 'postapoc', 'horror', 'cute', 'custom']);
  assert.deepEqual(projectPaletteOptions.map(o => o.value), ['bright', 'muted', 'dark', 'pastel', 'reference']);
  assert.deepEqual(projectStyleOptions.map(o => o.value), creationOptions.find(o => o.id === 'style')!.values.map(v => v.value));
  const guide = { genre: 'fantasy', style: 'anime', palette: 'pastel', notes: '두꺼운 외곽선', referenceVersionIds: ['r1'], updatedAt: 'x' };
  assert.equal(creationForSubject('robot', guide).attributes.style, 'anime');
  assert.equal(creationForSubject('robot').attributes.style, 'stylized');
  assert.equal(projectStyleSnapshot({ genre: 'nope', notes: '  ' }), undefined);
  const o = make('robot'); o.creation = creationForSubject('robot', guide);
  const image = compileCreation(o, 'I01', guide);
  assert.deepEqual(JSON.parse(String(image.settings.projectStyle)), { genre: 'fantasy', style: 'anime', palette: 'pastel', notes: '두꺼운 외곽선' });
  const line = projectArtDirectionLine(image.settings.projectStyle, image.settings['attr.style'])!;
  assert.equal(line, 'PROJECT ART DIRECTION (same for every object in this game): fantasy genre; anime style; soft pastel colors; notes: 두꺼운 외곽선.');
  // Frozen: changing the guide afterwards never changes the prepared snapshot.
  guide.palette = 'dark';
  assert.match(String(image.settings.projectStyle), /pastel/);
  // Same line for a different object → consistent look.
  const other = make('vehicle'); other.creation = creationForSubject('vehicle', { ...guide, palette: 'pastel' });
  assert.equal(projectArtDirectionLine(compileCreation(other, 'I01', { ...guide, palette: 'pastel' }).settings.projectStyle, 'anime'), line);
  // Model-only Tripo routes and local work do not carry it; text routes get it in the instruction.
  assert.equal(compileCreation(o, 'M01', guide).settings.projectStyle, undefined);
  assert.match(compileCreation(o, 'M03', guide).instruction, /PROJECT ART DIRECTION/);
  assert.equal(compileCreation(o, 'M15', guide).settings.projectStyle !== undefined, true);
  assert.equal(compileCreation(o, 'I01').settings.projectStyle, undefined, 'no guide → nothing frozen');
  // Object deliberately differs: allowed, flagged, and the line does not contradict the object.
  o.creation.attributes.style = 'realistic';
  assert(differsFromProjectStyle(o.creation, guide));
  assert(!differsFromProjectStyle(o.creation, { genre: 'fantasy' }));
  assert.match(projectArtDirectionLine(compileCreation(o, 'I01', guide).settings.projectStyle, 'realistic')!, /project style anime style, but this object is deliberately realistic/);
});

test('native image prompt carries the frozen art-direction line and only relevant settings', async () => {
  const { projectArtDirectionLine } = await import('../shared/graphics-creation');
  const settings = { projectStyle: JSON.stringify({ genre: 'scifi', palette: 'muted' }), 'attr.style': 'stylized', subject: 'robot' };
  assert.equal(projectArtDirectionLine(settings.projectStyle, settings['attr.style']), 'PROJECT ART DIRECTION (same for every object in this game): science fiction genre; muted desaturated colors.');
  assert.equal(imagePromptSettings(settings).projectStyle, undefined, 'stated once, not repeated in the settings JSON');
  assert.equal(astraPromptSettings(settings).projectStyle, undefined);
  assert.equal(projectArtDirectionLine('not json'), undefined);
});
