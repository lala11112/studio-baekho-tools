"""Synthetic rigs only. Every case goes through the real script with files on disk, as the app runs it."""
import bpy, json, math, subprocess, sys
from pathlib import Path
from mathutils import Matrix, Vector

root = Path(sys.argv[sys.argv.index('--') + 1])
script = Path(__file__).resolve().parents[1] / 'integrations/blender/graphics_retarget.py'
JOINTS = {  # human name: (x, y, z) for the left side / center, facing -Y like Blender characters
    'Hips': (0, 0, 1.0), 'Spine': (0, 0, 1.15), 'Chest': (0, 0, 1.3), 'Neck': (0, 0, 1.5), 'Head': (0, 0, 1.6),
    'UpperArm': (.2, 0, 1.45), 'LowerArm': (.47, .01, 1.45), 'Hand': (.72, 0, 1.45), 'UpperLeg': (.1, 0, .95), 'LowerLeg': (.1, -.01, .52), 'Foot': (.1, .02, .09), 'Toes': (.1, -.12, .02)}
PARENT = {'Spine': 'Hips', 'Chest': 'Spine', 'Neck': 'Chest', 'Head': 'Neck', 'UpperArm': 'Chest', 'LowerArm': 'UpperArm', 'Hand': 'LowerArm', 'UpperLeg': 'Hips', 'LowerLeg': 'UpperLeg', 'Foot': 'LowerLeg', 'Toes': 'Foot'}
CENTER = ('Hips', 'Spine', 'Chest', 'Neck', 'Head')
SCHEMES = {
    'app': ({'Hips': 'pelvis', 'Spine': 'spine', 'Chest': 'chest', 'Neck': 'neck', 'Head': 'head', 'UpperArm': 'upper_arm', 'LowerArm': 'forearm', 'Hand': 'hand', 'UpperLeg': 'thigh', 'LowerLeg': 'shin', 'Foot': 'foot', 'Toes': 'toe'}, '{}.L', '{}.R'),
    'unreal': ({'Hips': 'pelvis', 'Spine': 'spine_01', 'Chest': 'spine_02', 'Neck': 'neck_01', 'Head': 'head', 'UpperArm': 'upperarm', 'LowerArm': 'lowerarm', 'Hand': 'hand', 'UpperLeg': 'thigh', 'LowerLeg': 'calf', 'Foot': 'foot', 'Toes': 'ball'}, '{}_l', '{}_r'),
    'mixamo': ({'Hips': 'mixamorig:Hips', 'Spine': 'mixamorig:Spine', 'Chest': 'mixamorig:Spine1', 'Neck': 'mixamorig:Neck', 'Head': 'mixamorig:Head', 'UpperArm': 'Arm', 'LowerArm': 'ForeArm', 'Hand': 'Hand', 'UpperLeg': 'UpLeg', 'LowerLeg': 'Leg', 'Foot': 'Foot', 'Toes': 'ToeBase'}, 'mixamorig:Left{}', 'mixamorig:Right{}'),
    'rigify': ({'Hips': 'DEF-hips', 'Spine': 'DEF-spine', 'Chest': 'DEF-chest', 'Neck': 'DEF-neck', 'Head': 'DEF-head', 'UpperArm': 'DEF-upper_arm', 'LowerArm': 'DEF-forearm', 'Hand': 'DEF-hand', 'UpperLeg': 'DEF-thigh', 'LowerLeg': 'DEF-shin', 'Foot': 'DEF-foot', 'Toes': 'DEF-toe'}, '{}.L', '{}.R')}


def build(scheme, path, size=1.0, shin=1.0, roll=0.0, pose=None, animate=0, swap=False, skip=None, mesh=True):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    names, left, right = SCHEMES[scheme]
    arm = bpy.data.objects.new('Rig', bpy.data.armatures.new('Rig'))
    bpy.context.scene.collection.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode='EDIT')
    made = {}

    def point(h, s):
        x, y, z = JOINTS[h]
        if h in ('Foot', 'Toes'):
            z = z - .43 * (shin - 1)
        return Vector((x * s, y, z)) * size

    def add(h, s, name, parent):
        bone = arm.data.edit_bones.new(name)
        bone.head = point(h, s)
        child = next((c for c, p in PARENT.items() if p == h and c not in ('UpperLeg', 'UpperArm')), None)
        bone.tail = point(child, s) if child else bone.head + Vector((0, -.08, 0) if h == 'Toes' else (0, 0, .1)) * size
        bone.roll = roll
        bone.parent = parent
        made[name] = bone
        return bone
    by = {}
    for h in CENTER:
        by[h] = add(h, 1, names[h], by.get(PARENT.get(h)))
    for s, form, tag in ((1, left, 'L'), (-1, right, 'R')):
        if swap:
            form = right if form == left else left
        for h in JOINTS:
            if h in CENTER or h == skip:
                continue
            parent = by.get(PARENT[h]) if PARENT[h] in CENTER else by.get(tag + PARENT[h])
            by[tag + h] = add(h, s, form.format(names[h]), parent)
    bpy.ops.object.mode_set(mode='OBJECT')
    if mesh:
        me = bpy.data.meshes.new('Body')
        me.from_pydata([point('Hips', 1), point('Head', 1), point('Foot', 1)], [], [(0, 1, 2)])
        ob = bpy.data.objects.new('Body', me)
        bpy.context.scene.collection.objects.link(ob)
        ob.parent = arm
        ob.modifiers.new('a', 'ARMATURE').object = arm
        ob.vertex_groups.new(name=names['Hips']).add([0, 1, 2], 1, 'REPLACE')

    def turn(name, axis, angle):
        # World-axis rotation regardless of bone roll.
        bone = arm.pose.bones[name]
        bone.rotation_mode = 'QUATERNION'
        rest = bone.bone.matrix_local.to_3x3()
        bone.rotation_quaternion = (rest.inverted() @ Matrix.Rotation(angle, 3, axis) @ rest).to_quaternion()
    if pose:
        # 'stance': the first frame was saved as the rest, close enough to standing to look like one.
        turn(left.format(names['UpperLeg']), 'X', .9 if pose is True else .12)
        if pose == 'stance':
            turn(right.format(names['UpperArm']), 'Y', .2)
        bpy.context.view_layer.objects.active = arm
        bpy.ops.object.mode_set(mode='POSE')
        bpy.ops.pose.armature_apply()
        bpy.ops.object.mode_set(mode='OBJECT')
    start_at_rest, animate = animate < 0, abs(animate)
    if animate:
        arm.animation_data_create()
        bpy.context.scene.render.fps = 30
        for f in range(1, animate + 1):
            t = (f - 1) / (animate - 1) * math.tau
            if start_at_rest and f == 1:
                for bone in arm.pose.bones:
                    bone.rotation_mode = 'QUATERNION'
                    bone.keyframe_insert('rotation_quaternion', frame=f)
                continue
            for s, form in ((1, left), (-1, right)):
                swing = math.sin(t + (0 if s > 0 else math.pi)) * .5
                turn(form.format(names['UpperLeg']), 'X', swing)
                turn(form.format(names['LowerLeg']), 'X', .25 + .2 * math.cos(t))
                turn(form.format(names['UpperArm']), 'Y', s * 1.1)
                turn(form.format(names['LowerArm']), 'Z', -s * .6)
            turn(names['Chest'], 'Z', math.sin(t) * .25)
            hips = arm.pose.bones[names['Hips']]
            hips.location = hips.bone.matrix_local.to_3x3().inverted() @ Vector((0, -.6 * (f - 1) / (animate - 1), -.05)) * size
            for bone in arm.pose.bones:
                bone.keyframe_insert('rotation_quaternion', frame=f)
            hips.keyframe_insert('location', frame=f)
        arm.animation_data.action.name = 'Source'
        bpy.context.scene.frame_start, bpy.context.scene.frame_end = 1, animate
    path = root / path
    if path.suffix == '.blend':
        bpy.ops.wm.save_as_mainfile(filepath=str(path))
    elif path.suffix == '.fbx':
        bpy.ops.export_scene.fbx(filepath=str(path), add_leaf_bones=False, bake_anim=bool(animate))
    else:
        bpy.ops.export_scene.gltf(filepath=str(path), export_format='GLB')
    return path


def run(name, motion, target, **extra):
    out = root / ('out-' + name)
    out.mkdir()
    spec = out / 'request.json'
    request = {'nonce': name, 'motion': str(motion), 'target': str(target), 'output': str(out), 'report': str(out / 'report.json'), 'clipName': 'Moved', 'fps': 30, **{k: str(v) if isinstance(v, Path) else v for k, v in extra.items()}}
    spec.write_text(json.dumps(request), encoding='utf-8')
    done = subprocess.run([bpy.app.binary_path, '--background', '--factory-startup', '--disable-autoexec', '--python-exit-code', '1', '--python', str(script), '--', str(spec)], capture_output=True, text=True, encoding='utf-8', errors='replace')
    assert done.returncode == 0, (name, (done.stdout + done.stderr)[-3000:])
    return json.loads((out / 'report.json').read_text(encoding='utf-8'))


checks = []


def good(name, report, legs, planted=True):
    assert report['ok'] and report['frames'] == 31 and report['clipName'] == 'Moved' and report['nonce'] == name, (name, report.get('error'))
    q = report['quality']['limbDirectionDegrees']
    assert all(v['max'] < .2 for k, v in q.items() if k.endswith('Arm')), (name, q)
    assert all(v['max'] < legs for k, v in q.items() if k.endswith('Leg')), (name, q)
    assert all(f['belowGroundCm'] < .5 and f['plantedHeightErrorCm'] < .5 for f in report['quality']['feet'].values()), (name, report['quality']['feet'])
    assert report['quality']['suddenTurns']['target'] == 0
    checks.append(name)


app = build('app', 'app.blend', size=.5, roll=.7)
for scheme, ext in (('unreal', 'fbx'), ('mixamo', 'glb'), ('rigify', 'blend'), ('app', 'fbx')):
    motion = build(scheme, f'{scheme}-motion.{ext}', size=1.3, roll=1.1, animate=31)
    good('from-' + scheme, run('from-' + scheme, motion, app), 1)
    good('to-' + scheme, run('to-' + scheme, build('unreal', f'u-{scheme}.fbx', animate=31), build(scheme, f'{scheme}-target.{ext}', size=.8, roll=-.4)), 1)
motion = root / 'unreal-motion.fbx'
report = run('short-shin', motion, build('app', 'short.blend', shin=.6))
good('short-shin', report, 60)
assert report['quality']['limbDirectionDegrees']['LeftLowerLeg']['max'] > 2, 'a body of other proportions must show a measured difference'

# The same clip name and travel reach every output file.
for mode in (False, True):
    run(f'travel-{mode}', motion, app, inPlace=mode)
    bpy.ops.wm.open_mainfile(filepath=str(root / f'out-travel-{mode}/asset.blend'))
    rig = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
    assert [a.name for a in bpy.data.actions] == ['Moved'] and rig.animation_data.action.name == 'Moved'
    at = []
    for f in (1, 31):
        bpy.context.scene.frame_set(f)
        at.append((rig.matrix_world @ rig.pose.bones['pelvis'].matrix).translation.copy())
    travel = -(at[1] - at[0]).y
    assert abs(travel - (0 if mode else .6 * .5)) < .02, (mode, travel)
    checks.append(f'travel-{mode}')

# Explicit contract bones win over names.
names = SCHEMES['app'][0]
bones = [{'boneName': names[h], 'humanName': h} for h in CENTER] + [{'boneName': names[h] + '.' + t, 'humanName': s + h} for h in names if h not in CENTER and h != 'Toes' for t, s in (('L', 'Left'), ('R', 'Right'))]
report = run('contract', motion, app, humanBones=bones)
assert report['ok'] and all({'boneName': pair[1], 'humanName': h} in bones for h, pair in report['mapping'].items())
checks.append('contract')

# A motion whose rest is not a standing pose needs the character it was made for.
posed = build('unreal', 'posed.blend', size=1.3, pose=True, animate=31, mesh=False)
report = run('posed', posed, app)
assert not report['ok'] and '기준 캐릭터' in report['error']
checks.append('posed-refused')
stance = build('unreal', 'stance.blend', size=1.3, pose='stance', animate=-31, mesh=False)
report = run('stance', stance, app)
assert not report['ok'] and '기준 캐릭터' in report['error'], report.get('quality')
checks.append('stance-refused')
report = run('posed-reference', posed, app, reference=build('unreal', 'standing.blend', size=1.3))
assert report['ok'], report.get('error')
checks.append('posed-reference')
report = run('wrong-reference', posed, app, reference=root / 'mixamo-motion.glb')
assert not report['ok'] and '뼈 이름' in report['error']
checks.append('wrong-reference')
report = run('wrong-size', posed, app, reference=build('unreal', 'small.blend', size=1.0))
assert not report['ok'] and '크기' in report['error']
checks.append('wrong-size')

for name, kwargs, text in (('swapped', {'swap': True}, '왼쪽'), ('no-hand', {'skip': 'Hand'}, '찾지 못')):
    report = run(name, build('unreal', f'{name}.fbx', animate=31, **kwargs), app)
    assert not report['ok'] and text in report['error'], (name, report.get('error'))
    assert not (root / f'out-{name}' / 'asset.blend').exists()
    checks.append(name)
report = run('no-action', build('unreal', 'still.blend'), app)
assert not report['ok'] and '동작' in report['error']
checks.append('no-action')
report = run('changed', motion, app, motionSha256='0' * 64)
assert not report['ok'] and '달라' in report['error']
checks.append('changed')
(root / 'result.json').write_text(json.dumps({'passed': True, 'checks': checks}), encoding='utf-8')
