"""Rig a four-legged animal or a bird with the user's installed Auto-Rig Pro.

rig:      opens a private copy, places ARP's reference bones on the confirmed joints, lets ARP build
          the control rig and the skin weights, and writes the joints and weights as data.
assemble: opens the untouched prepared scene and adds one plain game skeleton with those weights.
          Meshes, materials, textures and transforms stay exactly as prepared.
No AI, no service, no operating-system input. The add-on stays outside the app package.
"""
import bpy, addon_utils, sys, json, hashlib, math, traceback
from pathlib import Path
from mathutils import Matrix, Vector, kdtree

REQUEST_PATH = Path(sys.argv[sys.argv.index('--') + 1])
REQUEST = json.loads(REQUEST_PATH.read_text(encoding='utf-8-sig'))
REPORT = {'schemaVersion': 1, 'nonce': REQUEST['nonce'], 'mode': REQUEST['mode'], 'ok': False, 'paidSubmissions': 0, 'modelTurns': 0, 'osInputUsed': False}
MODULE = 'bl_ext.user_default.auto_rig_pro'

# game bone: (parent, joint it starts at, joint it ends at, ARP deform groups whose weights it receives)
QUADRUPED = {
    'Pelvis': ('Root', 'pelvis', 'spine', ['root.x']),
    'Spine': ('Pelvis', 'spine', 'spine2', ['spine_01.x']),
    'Spine2': ('Spine', 'spine2', 'spine3', ['spine_02.x']),
    'Chest': ('Spine2', 'spine3', 'chest', ['spine_03.x']),
    'Neck': ('Chest', 'chest', 'headBase', ['neck.x']),
    'Head': ('Neck', 'headBase', 'headTop', ['head.x']),
    'Tail01': ('Pelvis', 'tail0', 'tail1', ['c_tail_00.x']),
    'Tail02': ('Tail01', 'tail1', 'tail2', ['c_tail_01.x']),
    'Tail03': ('Tail02', 'tail2', 'tail3', ['c_tail_02.x']),
    'Tail04': ('Tail03', 'tail3', 'tail4', ['c_tail_03.x']),
    'EarBase.*': ('Head', 'earBase', 'earMid', ['c_ear_01.*']),
    'EarTip.*': ('EarBase.*', 'earMid', 'earTip', ['c_ear_02.*']),
    'HindUpper.*': ('Pelvis', 'hindHip', 'hindKnee', ['c_thigh_b.*']),
    'HindLower.*': ('HindUpper.*', 'hindKnee', 'hindHock', ['thigh_stretch.*', 'thigh_twist.*']),
    'HindAnkle.*': ('HindLower.*', 'hindHock', 'hindAnkle', ['leg_stretch.*', 'leg_twist.*']),
    'HindFoot.*': ('HindAnkle.*', 'hindAnkle', 'hindBall', ['foot.*']),
    'HindToes.*': ('HindFoot.*', 'hindBall', 'hindToe', ['toes_01.*']),
    'ForeUpper.*': ('Chest', 'foreTop', 'foreElbow', ['c_thigh_b_dupli_001.*']),
    'ForeLower.*': ('ForeUpper.*', 'foreElbow', 'foreWrist', ['thigh_stretch_dupli_001.*', 'thigh_twist_dupli_001.*']),
    'ForeWrist.*': ('ForeLower.*', 'foreWrist', 'foreAnkle', ['leg_stretch_dupli_001.*', 'leg_twist_dupli_001.*']),
    'ForeFoot.*': ('ForeWrist.*', 'foreAnkle', 'foreBall', ['foot_dupli_001.*']),
    'ForeToes.*': ('ForeFoot.*', 'foreBall', 'foreToe', ['toes_01_dupli_001.*']),
}
BIRD = {
    'Pelvis': ('Root', 'pelvis', 'spine', ['root.x']),
    'Spine': ('Pelvis', 'spine', 'spine2', ['spine_01.x']),
    'Chest': ('Spine', 'spine2', 'chest', ['spine_02.x']),
    'Neck': ('Chest', 'chest', 'headBase', ['neck.x']),
    'Head': ('Neck', 'headBase', 'headTop', ['head.x']),
    'HindUpper.*': ('Pelvis', 'hindHip', 'hindKnee', ['thigh_stretch.*', 'thigh_twist.*']),
    'HindLower.*': ('HindUpper.*', 'hindKnee', 'hindAnkle', ['leg_stretch.*', 'leg_twist.*']),
    'HindFoot.*': ('HindLower.*', 'hindAnkle', 'hindBall', ['foot.*']),
    'HindToes.*': ('HindFoot.*', 'hindBall', 'hindToe', ['toes_01.*']),
    'WingShoulder.*': ('Chest', 'wingBody', 'wingRoot', ['shoulder.*']),
    'WingUpper.*': ('WingShoulder.*', 'wingRoot', 'wingElbow', ['arm_stretch.*', 'arm_twist.*', 'c_arm_twist_offset.*']),
    'WingLower.*': ('WingUpper.*', 'wingElbow', 'wingWrist', ['forearm_stretch.*', 'forearm_twist.*']),
    'WingTip.*': ('WingLower.*', 'wingWrist', 'wingTip', ['hand.*']),
}
FEATHERS = [('hand_feather', 'WingTip.'), ('forearm_feather', 'WingLower.'), ('arm_feather', 'WingUpper.')]
FEATURES = {'Ear': 'ears', 'Tail': 'tail', 'Wing': 'wings'}


def sha(path):
    with open(path, 'rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def save_report():
    Path(REQUEST['report']).write_text(json.dumps(REPORT, ensure_ascii=False), encoding='utf-8')


def step(name):
    REPORT['currentStep'] = name
    save_report()
    print('PARTSMITH STEP', name, flush=True)


def along(points, count):
    lengths = [(b - a).length for a, b in zip(points, points[1:])]
    total, result = sum(lengths), []
    for k in range(count + 1):
        left = total * k / count
        for i, length in enumerate(lengths):
            if left <= length + 1e-12 or i == len(lengths) - 1:
                result.append(points[i].lerp(points[i + 1], min(1, left / length) if length else 0))
                break
            left -= length
    return result


def source_meshes():
    meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
    assert meshes, '모델 메시가 없습니다.'
    assert not any(o.type == 'ARMATURE' for o in bpy.context.scene.objects), '이미 뼈대가 있는 모델입니다. 리깅 전 모델을 사용하세요.'
    assert all(not o.data.shape_keys and not any(m.type == 'ARMATURE' for m in o.modifiers) for o in meshes), '모프·스킨이 없는 리깅 전 모델이 필요합니다.'
    return meshes


def canonical_matrix(meshes):
    """Rotate the chosen front to -Y (ARP's convention), centre the width and put the ground at zero."""
    angle = {'neg-y': 0, 'pos-y': math.pi, 'pos-x': -math.pi / 2, 'neg-x': math.pi / 2}[REQUEST['front']]
    turn = Matrix.Rotation(angle, 4, 'Z')
    points = [turn @ o.matrix_world @ v.co for o in meshes for v in o.data.vertices]
    low = Vector(min(p[i] for p in points) for i in range(3))
    high = Vector(max(p[i] for p in points) for i in range(3))
    size = high - low
    assert min(size) > 1e-6, '모델의 크기가 잘못됐습니다.'
    wanted = REQUEST['size']
    scale = max(size) / max(wanted)
    assert all(abs(size[i] - wanted[i] * scale) <= max(size) * .02 for i in range(3)), '화면에서 본 모델과 리깅할 원본의 비율이 다릅니다. 관절 위치를 다시 맞추세요.'
    offset = Matrix.Translation(Vector((-(low.x + high.x) / 2, -(low.y + high.y) / 2, -low.z)))
    # ARP's tools assume a body of roughly one to two metres.
    grow = Matrix.Scale(1.6 / max(size), 4)
    return grow @ offset @ turn, size * (1.6 / max(size))


def joints(size):
    markers = REQUEST['markers']
    def point(name):
        x, y, z = markers[name]
        return Vector(((x - .5) * size.x, (y - .5) * size.y, z * size.z))
    j = {name: point(name) for name in markers}
    back = along([j['pelvis'], j['spine'], j['chest']], 4 if REQUEST['body'] == 'quadruped' else 3)
    if REQUEST['body'] == 'quadruped':
        j['spine'], j['spine2'], j['spine3'] = back[1], back[2], back[3]
    else:
        j['spine'], j['spine2'] = back[1], back[2]
    for leg in ['hind'] + (['fore'] if REQUEST['body'] == 'quadruped' else []):
        ankle, toe = j[leg + 'Ankle'], j[leg + 'Toe']
        j[leg + 'Ball'] = ankle.lerp(toe, .55)
    if REQUEST['body'] == 'quadruped':
        # Missing appendages stay as tiny bones inside the body; their weights return to the body afterwards.
        if not REQUEST['tail']:
            j['tailStart'] = j['pelvis'] + Vector((0, size.y * .02, 0)); j['tailEnd'] = j['tailStart'] + Vector((0, size.y * .02, 0))
        for i, p in enumerate(along([j['tailStart'], j['tailEnd']], 4)): j['tail%d' % i] = p
        if not REQUEST['ears']:
            j['earBase'] = j['headBase'].lerp(j['headTop'], .5) + Vector((size.x * .03, 0, 0)); j['earTip'] = j['earBase'] + Vector((0, 0, size.z * .03))
        j['earMid'] = j['earBase'].lerp(j['earTip'], .48)
    else:
        j['wingBody'] = j['wingRoot'].lerp(Vector((0, j['chest'].y, j['chest'].z)), .6)
    for start, end in pairs():
        assert (j[end] - j[start]).length > max(size) * .004, '관절이 너무 가까이 겹쳐 있습니다: %s · %s' % (start, end)
    return j


def pairs():
    table = QUADRUPED if REQUEST['body'] == 'quadruped' else BIRD
    return [(start, end) for _, start, end, _ in table.values()]


def game_bones():
    """The skeleton the game receives, with left and right written out."""
    table, result = (QUADRUPED if REQUEST['body'] == 'quadruped' else BIRD), {}
    for name, (parent, start, end, groups) in table.items():
        if name.startswith('Tail') and not REQUEST['tail'] or name.startswith('Ear') and not REQUEST['ears']: continue
        for side in (('l', 'L', 1), ('r', 'R', -1)) if '*' in name else (None,):
            swap = (lambda v, s=side: v.replace('*', s[1])) if side else (lambda v: v)
            result[swap(name)] = {'parent': swap(parent), 'start': start, 'end': end, 'side': side[2] if side else 0,
                                  'groups': [g.replace('*', side[0]) if side else g for g in groups],
                                  'feature': next((feature for prefix, feature in FEATURES.items() if name.startswith(prefix)), None)}
    return result


def group_targets(names):
    """Every ARP deform group that may hold weight must belong to exactly one game bone."""
    bones, targets = game_bones(), {}
    for bone, info in bones.items():
        for group in info['groups']: targets[group] = bone
    for name in names:
        if name in targets: continue
        side = {'.l': 'L', '.r': 'R'}.get(name[-2:], '')
        feather = next((prefix for prefix, bone in FEATHERS if bone and name.replace('c_', '').startswith(prefix)), None)
        if name.startswith('c_tail_'): targets[name] = 'Pelvis'
        elif name.startswith('c_ear_') or name.startswith(('c_skull', 'jawbone', 'c_jaw')): targets[name] = 'Head'
        elif feather: targets[name] = dict(FEATHERS)[feather] + side
        elif name.startswith(('thigh', 'leg')) and side and REQUEST['body'] == 'bird': targets[name] = ('HindUpper.' if name.startswith('thigh') else 'HindLower.') + side
        elif name.startswith(('arm', 'c_arm', 'forearm')) and side: targets[name] = ('WingLower.' if name.startswith('forearm') else 'WingUpper.') + side
    return targets


def place_quadruped(put, j):
    put('root_ref.x', j['pelvis'], j['spine']); put('spine_01_ref.x', j['spine'], j['spine2'])
    put('spine_02_ref.x', j['spine2'], j['spine3']); put('spine_03_ref.x', j['spine3'], j['chest'])
    put('neck_ref.x', j['chest'], j['headBase']); put('head_ref.x', j['headBase'], j['headTop'])
    for i in range(4): put('tail_0%d_ref.x' % i, j['tail%d' % i], j['tail%d' % (i + 1)])
    for side, sign in (('.l', 1), ('.r', -1)):
        m = lambda v: Vector((v.x * sign, v.y, v.z))
        put('ear_01_ref' + side, m(j['earBase']), m(j['earMid'])); put('ear_02_ref' + side, m(j['earMid']), m(j['earTip']))
        for leg, suffix, names in (('hind', '', ['Hip', 'Knee', 'Hock', 'Ankle', 'Ball', 'Toe']), ('fore', '_dupli_001', ['Top', 'Elbow', 'Wrist', 'Ankle', 'Ball', 'Toe'])):
            chain = [m(j[leg + n]) for n in names]
            for i, bone in enumerate(('thigh_b', 'thigh', 'leg', 'foot', 'toes')): put(bone + '_ref' + suffix + side, chain[i], chain[i + 1])
            foot_guides(put, suffix + side, sign, chain[3], chain[5])


def place_bird(put, j, eb, inverse):
    arms = {}
    for side, sign in (('.l', 1), ('.r', -1)):
        m = lambda v: Vector((v.x * sign, v.y, v.z))
        for bone in ('arm', 'forearm', 'hand'):
            b = eb[bone + '_ref' + side]; arms[bone + side] = (b.head.copy(), b.tail.copy())
        put('thigh_ref' + side, m(j['hindHip']), m(j['hindKnee'])); put('leg_ref' + side, m(j['hindKnee']), m(j['hindAnkle']))
        put('foot_ref' + side, m(j['hindAnkle']), m(j['hindBall'])); put('toes_ref' + side, m(j['hindBall']), m(j['hindToe']))
        foot_guides(put, side, sign, m(j['hindAnkle']), m(j['hindToe']))
        feathers = [b for b in eb if '_feather_' in b.name and '_ref' in b.name and b.name.endswith(side)]
        saved = {b.name: (b.head.copy(), b.tail.copy()) for b in feathers}
        put('shoulder_ref' + side, m(j['wingBody']), m(j['wingRoot'])); put('arm_ref' + side, m(j['wingRoot']), m(j['wingElbow']))
        put('forearm_ref' + side, m(j['wingElbow']), m(j['wingWrist'])); put('hand_ref' + side, m(j['wingWrist']), m(j['wingTip']))
        # Feather guides follow their wing segment; their weights are merged into that segment later.
        for b in feathers:
            segment = 'hand' if b.name.startswith('hand') else 'forearm' if b.name.startswith('forearm') else 'arm'
            (h, t), target = arms[segment + side], eb[segment + '_ref' + side]
            scale = (target.tail - target.head).length / max((t - h).length, 1e-9)
            turn = (t - h).rotation_difference(target.tail - target.head)
            b.head = target.head + turn @ (saved[b.name][0] - h) * scale; b.tail = target.head + turn @ (saved[b.name][1] - h) * scale
    put('root_ref.x', j['pelvis'], j['spine']); put('spine_01_ref.x', j['spine'], j['spine2']); put('spine_02_ref.x', j['spine2'], j['chest'])
    put('neck_ref.x', j['chest'], j['headBase']); put('head_ref.x', j['headBase'], j['headTop'])


def foot_guides(put, suffix, sign, ankle, toe):
    length = max((toe - ankle).length, 1e-4)
    heel = Vector((ankle.x, ankle.y + length * .25, 0)); step_ = Vector((0, -length * .25, 0)); wide = Vector((length * .35 * sign, 0, 0))
    put('foot_heel_ref' + suffix, heel, heel + step_)
    put('foot_bank_01_ref' + suffix, heel + wide, heel + wide + step_); put('foot_bank_02_ref' + suffix, heel - wide, heel - wide + step_)


def attach_small_pieces(meshes, weights):
    """Eyes, whiskers and loose ornaments move as one piece with the body part they sit on."""
    pieces = []
    for o in meshes:
        links = [[] for _ in o.data.vertices]
        for edge in o.data.edges:
            a, b = edge.vertices; links[a].append(b); links[b].append(a)
        unseen = set(range(len(links)))
        while unseen:
            pending = [unseen.pop()]; found = list(pending)
            while pending:
                for v in links[pending.pop()]:
                    if v in unseen: unseen.remove(v); found.append(v); pending.append(v)
            points = [o.data.vertices[i].co for i in found]
            pieces.append((o, found, sum((max(p[k] for p in points) - min(p[k] for p in points)) ** 2 for k in range(3)) ** .5))
    total, longest = sum(len(found) for _, found, _ in pieces), max(size for _, _, size in pieces)
    body = [piece for piece in pieces if len(piece[1]) >= total * .15 or piece[2] >= longest * .35]
    loose = [piece for piece in pieces if piece not in body]
    anchors = [(o, i) for o, found, _ in body for i in found]
    if not loose or not anchors: return 0
    tree = kdtree.KDTree(len(anchors))
    for index, (o, i) in enumerate(anchors): tree.insert(o.data.vertices[i].co, index)
    tree.balance()
    for o, found, _ in loose:
        _, index, _ = min((tree.find(o.data.vertices[i].co) for i in found), key=lambda hit: hit[2])
        anchor, vertex = anchors[index]
        for i in found: weights[o.name][i] = dict(weights[anchor.name][vertex])
    return len(loose)


def rig():
    source = REQUEST['sourceBlend']
    assert sha(source) == REQUEST['sourceSha256'], '원본이 바뀌었습니다.'
    meshes = source_meshes()
    matrix, size = canonical_matrix(meshes)
    j = joints(size)
    scene = bpy.context.scene
    for o in meshes:
        world = matrix @ o.matrix_world
        o.parent = None
        o.data = o.data.copy()
        o.data.transform(world); o.matrix_world = Matrix()
        for m in list(o.modifiers): o.modifiers.remove(m)
        o.vertex_groups.clear()
        o.hide_set(False); o.hide_viewport = False
    scene.unit_settings.scale_length = 1
    for o in [o for o in scene.objects if o.type != 'MESH']: bpy.data.objects.remove(o, do_unlink=True)
    window = bpy.context.window_manager.windows[0]
    area = next(a for a in window.screen.areas if a.type == 'VIEW_3D'); region = next(r for r in area.regions if r.type == 'WINDOW')
    with bpy.context.temp_override(window=window, area=area, region=region, scene=window.scene, view_layer=window.view_layer, space_data=area.spaces.active):
        step('place-skeleton')
        bpy.ops.arp.append_arp(rig_preset='dog' if REQUEST['body'] == 'quadruped' else 'bird')
        arp = bpy.context.view_layer.objects.active
        assert arp and arp.type == 'ARMATURE', 'Auto-Rig Pro 뼈대를 불러오지 못했습니다.'
        bpy.ops.arp.edit_ref()
        eb = arp.data.edit_bones; arp.data.use_mirror_x = False
        if REQUEST['body'] == 'quadruped':
            for b in eb: b.select = b.select_head = b.select_tail = False
            head = eb['head_ref.x']; head.select = head.select_head = head.select_tail = True; eb.active = head
            sys.modules[MODULE + '.src.auto_rig'].set_facial(enable=False)
            if bpy.ops.arp.edit_ref.poll(): bpy.ops.arp.edit_ref()
            elif bpy.context.mode != 'EDIT_ARMATURE': bpy.ops.object.mode_set(mode='EDIT')
            eb = arp.data.edit_bones
        inverse = arp.matrix_world.inverted()
        def put(name, head, tail):
            bone = eb.get(name)
            assert bone, 'Auto-Rig Pro 뼈대 구성이 예상과 다릅니다: ' + name
            bone.head = inverse @ head; bone.tail = inverse @ tail
        place_quadruped(put, j) if REQUEST['body'] == 'quadruped' else place_bird(put, j, eb, inverse)
        bpy.ops.object.mode_set(mode='OBJECT')
        step('match-control-rig')
        bpy.ops.arp.match_to_rig('EXEC_DEFAULT')
        if bpy.context.mode != 'OBJECT': bpy.ops.object.mode_set(mode='OBJECT')
        step('bind-weights')
        bpy.ops.object.select_all(action='DESELECT')
        for o in meshes: o.select_set(True)
        arp.select_set(True); bpy.context.view_layer.objects.active = arp
        scene.arp_bind_engine = 'HEAT_MAP'; scene.arp_bind_scale_fix = True; scene.arp_bind_preserve = False
        bpy.ops.arp.bind_to_rig('EXEC_DEFAULT')
    step('read-weights')
    used = {g.name for o in meshes for g in o.vertex_groups}
    deform = {b.name for b in arp.data.bones if b.use_deform}
    targets = group_targets(used & deform)
    unknown = sorted(name for name in used & deform if name not in targets and any(any(g.group == o.vertex_groups[name].index and g.weight > 1e-4 for g in v.groups) for o in meshes if name in o.vertex_groups for v in o.data.vertices))
    assert not unknown, 'Auto-Rig Pro가 예상하지 못한 뼈에 가중치를 만들었습니다: ' + ', '.join(unknown[:5])
    weights, repaired = {}, 0
    for o in meshes:
        names = {g.index: g.name for g in o.vertex_groups}
        rows = []
        for v in o.data.vertices:
            row = {}
            for g in v.groups:
                bone = targets.get(names[g.group])
                if bone and math.isfinite(g.weight) and g.weight > 0: row[bone] = row.get(bone, 0) + g.weight
            rows.append(row)
        filled = [i for i, row in enumerate(rows) if sum(row.values()) > 1e-4]
        if len(filled) < len(rows):
            if filled:
                tree = kdtree.KDTree(len(filled))
                for i in filled: tree.insert(o.data.vertices[i].co, i)
                tree.balance()
                for i, row in enumerate(rows):
                    if sum(row.values()) <= 1e-4: rows[i] = dict(rows[tree.find(o.data.vertices[i].co)[1]])
            repaired += len(rows) - len(filled)
        weights[o.name] = rows
    loose = [name for name, rows in weights.items() if not any(rows)]
    assert len(loose) < len(meshes), 'Auto-Rig Pro가 모델에 가중치를 만들지 못했습니다. 관절 위치를 확인하세요.'
    if loose:
        tree_points = [(o.data.vertices[i].co, weights[o.name][i]) for o in meshes if o.name not in loose for i in range(len(o.data.vertices))]
        tree = kdtree.KDTree(len(tree_points))
        for i, (co, _) in enumerate(tree_points): tree.insert(co, i)
        tree.balance()
        for o in meshes:
            if o.name in loose: weights[o.name] = [dict(tree_points[tree.find(v.co)[1]][1]) for v in o.data.vertices]
    attached = attach_small_pieces(meshes, weights)
    for rows in weights.values():
        for i, row in enumerate(rows):
            best = sorted(row.items(), key=lambda item: -item[1])[:4]; total = sum(w for _, w in best)
            rows[i] = {bone: w / total for bone, w in best if w / total >= .005}
            total = sum(rows[i].values()); rows[i] = {bone: w / total for bone, w in rows[i].items()}
    back = matrix.inverted()
    data = {'bones': [], 'weights': weights, 'root': list(back @ Vector((0, 0, 0))), 'rootTail': list(back @ Vector((0, 0, size.z * .1)))}
    for name, info in game_bones().items():
        flip = lambda v: Vector((v.x * (info['side'] or 1), v.y, v.z)) if info['side'] else v
        up = (back.to_3x3() @ Vector((0, -1, 0))).normalized()
        data['bones'].append({'name': name, 'parent': info['parent'], 'head': list(back @ flip(j[info['start']])), 'tail': list(back @ flip(j[info['end']])), 'feature': info['feature'], 'forward': list(up)})
    Path(REQUEST['skin']).write_text(json.dumps(data), encoding='utf-8')
    bpy.ops.wm.save_as_mainfile(filepath=REQUEST['controlBlend'], compress=True)
    assert sha(source) == REQUEST['sourceSha256'], '원본이 바뀌었습니다.'
    REPORT.update({'ok': True, 'nearestWeightVertices': repaired, 'looseMeshes': loose, 'attachedPieces': attached, 'bones': len(data['bones']), 'controlBones': len(arp.data.bones),
                   'addonVersion': addon_version(), 'skinSha256': sha(REQUEST['skin']), 'controlSha256': sha(REQUEST['controlBlend'])})


def addon_version():
    import tomllib
    manifest = Path(sys.modules[MODULE].__file__).parent / 'blender_manifest.toml'
    return tomllib.loads(manifest.read_text(encoding='utf-8')).get('version', '') if manifest.is_file() else ''


def assemble():
    assert sha(REQUEST['sourceBlend']) == REQUEST['sourceSha256'], '원본이 바뀌었습니다.'
    bpy.ops.wm.open_mainfile(filepath=REQUEST['sourceBlend'], load_ui=False)
    meshes = source_meshes()
    data = json.loads(Path(REQUEST['skin']).read_text(encoding='utf-8'))
    assert sha(REQUEST['skin']) == REQUEST['skinSha256'], '가중치 기록이 바뀌었습니다.'
    assert {o.name: len(o.data.vertices) for o in meshes} == {name: len(rows) for name, rows in data['weights'].items()}, '가중치와 원본 정점이 다릅니다.'
    armature = bpy.data.armatures.new('Rig'); rig_object = bpy.data.objects.new('Rig', armature)
    bpy.context.scene.collection.objects.link(rig_object)
    bpy.ops.object.select_all(action='DESELECT')
    rig_object.select_set(True); bpy.context.view_layer.objects.active = rig_object
    bpy.ops.object.mode_set(mode='EDIT')
    root = armature.edit_bones.new('Root'); root.head = data['root']; root.tail = data['rootTail']; root.use_deform = False
    for item in data['bones']:
        bone = armature.edit_bones.new(item['name']); bone.head = item['head']; bone.tail = item['tail']; bone.use_deform = True
        bone.align_roll(Vector(item['forward']) if abs((bone.tail - bone.head).normalized().dot(Vector(item['forward']))) < .95 else Vector((0, 0, 1)))
    for item in data['bones']: armature.edit_bones[item['name']].parent = armature.edit_bones[item['parent']]
    bpy.ops.object.mode_set(mode='OBJECT')
    for item in data['bones']:
        if item['feature']: armature.bones[item['name']]['partsmith_feature'] = item['feature']
    for o in meshes:
        rows = data['weights'][o.name]
        groups = {name: o.vertex_groups.new(name=name) for name in sorted({bone for row in rows for bone in row})}
        for i, row in enumerate(rows):
            for bone, weight in row.items(): groups[bone].add([i], weight, 'REPLACE')
        modifier = o.modifiers.new('Armature', 'ARMATURE'); modifier.object = rig_object
    bpy.ops.wm.save_as_mainfile(filepath=REQUEST['output'], compress=True)
    REPORT.update({'ok': True, 'outputSha256': sha(REQUEST['output'])})


def guarded(work):
    try:
        work()
    except Exception as error:
        REPORT['ok'] = False; REPORT['error'] = str(error); REPORT['traceback'] = traceback.format_exc()
        traceback.print_exc()
    save_report()
    if not bpy.app.background: bpy.app.timers.register(lambda: bpy.ops.wm.quit_blender() and None, first_interval=.1)


if REQUEST['mode'] == 'assemble':
    guarded(assemble)
else:
    def start():
        addon_utils.enable(MODULE, default_set=True, persistent=True)
        assert MODULE in bpy.context.preferences.addons, 'Auto-Rig Pro를 켜지 못했습니다. Blender에 설치되어 있는지 확인하세요.'
        bpy.ops.wm.open_mainfile(filepath=REQUEST['sourceBlend'], load_ui=False)
        bpy.app.timers.register(lambda: guarded(rig), first_interval=1.0)
    try:
        start()
    except Exception as problem:
        message = problem
        def fail(): raise RuntimeError(str(message))
        guarded(fail)
