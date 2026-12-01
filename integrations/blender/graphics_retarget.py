"""Move one humanoid motion onto another humanoid skeleton. Local Blender only, no AI and no service.

Bones are paired by anatomy names and then verified by joint positions and hierarchy. Rotations are
transferred between anatomical frames built from the joints at rest, so different bone axes, rolls, import
orientations and T/A rest poses do not matter. Legs are solved to the scaled ankle path, which keeps planted
feet planted on a body of another size. The result is measured and reported; it is never called exact.
"""
import bpy, sys, json, math, re, hashlib
from pathlib import Path
from mathutils import Matrix, Vector, Quaternion

SIDES = ('Left', 'Right')
CORE = ['Hips', 'Spine', 'Neck', 'Head'] + [s + p for s in SIDES for p in ('UpperArm', 'LowerArm', 'Hand', 'UpperLeg', 'LowerLeg', 'Foot')]
FINGERS = ('Thumb', 'Index', 'Middle', 'Ring', 'Little')
JOINTS = ('Proximal', 'Intermediate', 'Distal')


class RetargetError(Exception):
    pass


def sha(path):
    return hashlib.file_digest(open(path, 'rb'), 'sha256').hexdigest()


# ---------------------------------------------------------------- which bone is which
def canonical(name):
    """Normalizes common naming schemes (Unreal, Mixamo, Auto-Rig Pro, Rigify, Unity, this app) to (part, side)."""
    raw = name.split(':')[-1]
    raw = re.sub(r'^(mixamorig\d*|bip\d*|def|org|b)[_\-. ]+', '', raw, flags=re.I)
    raw = re.sub(r'^mixamorig\d*', '', raw, flags=re.I)
    raw = re.sub(r'^c_', '', raw)
    if re.search(r'twist|_end$|ik|pole|ctrl|helper|offset|_ref$|bend|roll', raw, re.I):
        return None
    side = ''
    for pattern, value in ((r'(?:^|[_\-. ])(left|l)(?:$|[_\-. ])', 'Left'), (r'(?:^|[_\-. ])(right|r)(?:$|[_\-. ])', 'Right')):
        if re.search(pattern, raw, re.I):
            side = value
            raw = re.sub(pattern, '_', raw, count=1, flags=re.I)
            break
    if not side:
        for pattern, value in ((r'^left', 'Left'), (r'^right', 'Right'), (r'(?<=[a-z0-9])L$', 'Left'), (r'(?<=[a-z0-9])R$', 'Right')):
            flags = re.I if pattern.startswith('^') else 0
            if re.search(pattern, raw, flags):
                side = value
                raw = re.sub(pattern, '', raw, count=1, flags=flags)
                break
    raw = re.sub(r'\.x$', '', raw)
    key = re.sub(r'[^a-z0-9]', '', re.sub(r'stretch', '', raw.lower()))
    return key, side


CENTER = [(r'^(hips?|pelvis|root)$', 'Hips'), (r'^(head)$', 'Head'), (r'^neck0*1?$', 'Neck')]
LIMB = [(r'^(shoulder|clavicle|collar)$', 'Shoulder'), (r'^(upperarm|arm|uparm)$', 'UpperArm'), (r'^(lowerarm|forearm)$', 'LowerArm'), (r'^(hand|wrist)$', 'Hand'),
        (r'^(thigh|upleg|upperleg)$', 'UpperLeg'), (r'^(shin|calf|leg|lowerleg)$', 'LowerLeg'), (r'^(foot|ankle)$', 'Foot'), (r'^(toe|toes|toebase|ball|toes?0*1)$', 'Toes')]


def chain(bone):
    while bone:
        yield bone
        bone = bone.parent


def detect(rig):
    found = {}

    def put(human, bone):
        found.setdefault(human, []).append(bone)
    spine = []
    for bone in rig.data.bones:
        value = canonical(bone.name)
        if not value:
            continue
        key, side = value
        if not side:
            for pattern, human in CENTER:
                if re.match(pattern, key):
                    put(human, bone)
            if re.match(r'^(spine\d*|chest|upperchest|torso)$', key):
                spine.append(bone)
            continue
        for pattern, human in LIMB:
            if re.match(pattern, key):
                put(side + human, bone)
        for finger, names in (('Thumb', 'thumb'), ('Index', 'index'), ('Middle', 'middle|mid'), ('Ring', 'ring'), ('Little', 'pinky|little')):
            m = re.match(r'^(?:hand)?(?:' + names + r')(?:finger)?0*([1-3])$', key)
            if m:
                put(side + finger + JOINTS[int(m.group(1)) - 1], bone)
    result = {}
    for human, bones in found.items():
        if human == 'Hips' and len(bones) > 1:
            # A separate root above the pelvis is common: the hips are the bone both legs hang on.
            legs = [found.get(s + 'UpperLeg', [None])[0] for s in SIDES]
            near = [b for b in bones if all(leg and b in list(chain(leg)) for leg in legs)]
            bones = sorted(near, key=lambda b: -len(list(chain(b))))[:1]
        if len(bones) == 1:
            result[human] = bones[0].name
    head = rig.data.bones.get(result.get('Head', ''))
    hips = rig.data.bones.get(result.get('Hips', ''))
    if head and hips:
        path = [b for b in chain(head) if b in spine and hips in list(chain(b)) and b != hips]
        path.reverse()
        for human, bone in zip(('Spine', 'Chest', 'UpperChest'), path if len(path) <= 3 else [path[0], path[len(path) // 2], path[-1]]):
            result[human] = bone.name
        if 'Neck' not in result and head.parent and head.parent.name not in result.values():
            result['Neck'] = head.parent.name
    return result


def check(rig, mapping, label):
    missing = [h for h in CORE if h not in mapping and h != 'Neck']
    if missing:
        raise RetargetError(f'{label}에서 필요한 뼈를 찾지 못했습니다: ' + ', '.join(missing))
    if len(set(mapping.values())) != len(mapping):
        raise RetargetError(f'{label}의 뼈가 두 부위에 겹쳐 연결됐습니다.')
    bones = rig.data.bones
    for s in SIDES:
        for parent, child in (('Hips', s + 'UpperLeg'), (s + 'UpperLeg', s + 'LowerLeg'), (s + 'LowerLeg', s + 'Foot'), ('Hips', s + 'UpperArm'), (s + 'UpperArm', s + 'LowerArm'), (s + 'LowerArm', s + 'Hand')):
            if bones[mapping[parent]] not in list(chain(bones[mapping[child]].parent)):
                raise RetargetError(f'{label}의 뼈 순서가 사람 구조와 다릅니다: {mapping[parent]} → {mapping[child]}')


class Body:
    """Rest joints of one rig in world space, plus its own left/forward/up."""

    def __init__(self, rig, mapping, label, rest=None):
        check(rig, mapping, label)
        self.rig, self.map, self.label = rig, mapping, label
        world = rig.matrix_world
        self.rest = rest or {h: world @ rig.data.bones[b].matrix_local for h, b in mapping.items()}
        self.joint = {h: m.translation.copy() for h, m in self.rest.items()}
        j = self.joint
        up = j['Head'] - j['Hips']
        left = (j['LeftUpperLeg'] - j['RightUpperLeg']).normalized() + (j['LeftUpperArm'] - j['RightUpperArm']).normalized()
        if up.length < 1e-6 or left.length < .5:
            raise RetargetError(f'{label}의 몸 방향을 계산할 수 없습니다.')
        up.normalize()
        left = (left - up * left.dot(up)).normalized()
        forward = left.cross(up).normalized()
        toes = [j[s + 'Toes'] - j[s + 'Foot'] for s in SIDES if s + 'Toes' in j]
        if toes and sum((t.normalized().dot(forward) for t in toes)) < 0:
            raise RetargetError(f'{label}의 왼쪽·오른쪽 이름이 실제 몸 방향과 반대입니다.')
        self.basis = Matrix((left, forward, up)).transposed()  # columns: body axes in world
        local = lambda p: self.basis.transposed() @ p
        self.local = {h: local(p) for h, p in j.items()}
        self.ankle = sum(self.local[s + 'Foot'].z for s in SIDES) / 2
        self.leg = sum((j[s + 'UpperLeg'] - j[s + 'LowerLeg']).length + (j[s + 'LowerLeg'] - j[s + 'Foot']).length for s in SIDES) / 2
        if self.leg < 1e-6:
            raise RetargetError(f'{label}의 다리 길이를 계산할 수 없습니다.')
        self.frame = {h: self.anatomical(h) for h in mapping}

    def neutral(self, strict=False):
        """Why this rest is not a standing reference pose, or None. Animation-only files often carry a moving rest."""
        j = self.local
        for s in SIDES:
            for a, b in (('UpperLeg', 'LowerLeg'), ('LowerLeg', 'Foot')):
                if (j[s + b] - j[s + a]).normalized().dot(Vector((0, 0, -1))) < math.cos(math.radians(15 if strict else 30)):
                    return '다리가 서 있는 자세가 아닙니다'
        if abs(j['LeftFoot'].z - j['RightFoot'].z) > .06 * self.leg or abs(j['LeftFoot'].y - j['RightFoot'].y) > (.03 if strict else .2) * self.leg:
            return '두 발의 위치가 다릅니다'
        for a, b in (('UpperArm', 'LowerArm'), ('LowerArm', 'Hand'), *((('UpperLeg', 'LowerLeg'), ('LowerLeg', 'Foot')) if strict else ())):
            l, r = ((j[s + b] - j[s + a]).normalized() for s in SIDES)
            if Vector((-l.x, l.y, l.z)).dot(r) < math.cos(math.radians(4 if strict else 20)):
                return '팔다리가 좌우 대칭이 아닙니다'
        return None

    def child(self, human):
        j = self.joint
        nexts = {'Hips': ['Spine'], 'Spine': ['Chest', 'Neck', 'Head'], 'Chest': ['UpperChest', 'Neck', 'Head'], 'UpperChest': ['Neck', 'Head'], 'Neck': ['Head']}
        if human in nexts:
            options = nexts[human]
        else:
            side = 'Left' if human.startswith('Left') else 'Right' if human.startswith('Right') else ''
            part = human[len(side):]
            table = {'Shoulder': ['UpperArm'], 'UpperArm': ['LowerArm'], 'LowerArm': ['Hand'], 'Hand': ['MiddleProximal', 'IndexProximal'], 'UpperLeg': ['LowerLeg'], 'LowerLeg': ['Foot'], 'Foot': ['Toes']}
            for finger in FINGERS:
                for a, b in zip(JOINTS, JOINTS[1:]):
                    table[finger + a] = [finger + b]
            options = [side + o for o in table.get(part, [])]
        for option in options:
            if option in j and (j[option] - j[human]).length > 1e-6:
                return j[option]
        return None

    def anatomical(self, human):
        """Frame in body axes: along the limb, completed by the body direction that is stable for that limb."""
        point = self.child(human)
        left, forward, up = (Vector(self.basis.col[i]) for i in range(3))
        part = re.sub('^(Left|Right)', '', human)
        if point is not None:
            direction = (point - self.joint[human]).normalized()
        elif part == 'Foot':
            direction = forward
        elif part in ('Head', 'Toes'):
            direction = up if part == 'Head' else forward
        else:
            parent = {'Distal': 'Intermediate'}.get(re.sub('^(Thumb|Index|Middle|Ring|Little)', '', part))
            base = human[:-len('Distal')] + 'Intermediate' if parent else (human[:4 if human.startswith('Left') else 5] + 'LowerArm' if part == 'Hand' else None)
            direction = (self.joint[human] - self.joint[base]).normalized() if base in self.joint else up
        if part in ('Hips', 'Spine', 'Chest', 'UpperChest', 'Neck', 'Head'):
            # The torso's own axis differs between skeletons; its upright direction is what must match.
            direction = up
        if part == 'Foot':
            direction = (direction - up * direction.dot(up))
            direction = forward if direction.length < 1e-4 else direction.normalized()
        reference = up if part in ('Foot', 'Toes') else forward
        if abs(direction.dot(reference)) > .95:
            reference = up if reference is forward else forward
        third = direction.cross(reference).normalized()
        second = third.cross(direction).normalized()
        return self.basis.transposed() @ Matrix((direction, second, third)).transposed()


def rotation(matrix):
    return matrix.to_quaternion().to_matrix()


def solve_leg(hip, ankle, upper, lower, pole):
    """Knee position of a two-bone leg reaching `ankle`, bending toward `pole`."""
    span = ankle - hip
    distance = span.length
    reach = min(max(distance, abs(upper - lower) + 1e-6), (upper + lower) * .9999)
    short = distance - reach
    axis = span.normalized() if distance > 1e-9 else Vector((0, 0, -1))
    along = (upper * upper - lower * lower + reach * reach) / (2 * reach)
    height = math.sqrt(max(0, upper * upper - along * along))
    bend = pole - axis * pole.dot(axis)
    bend = bend.normalized() if bend.length > 1e-6 else Vector((0, -1, 0))
    return hip + axis * along + bend * height, hip + axis * reach, max(0, short)


def aim(direction, reference):
    direction = direction.normalized()
    third = direction.cross(reference).normalized()
    return Matrix((direction, third.cross(direction).normalized(), third)).transposed()


def sample(body, frames):
    """Source joints and rotations in the source's own body axes, per frame."""
    scene = bpy.context.scene
    out = []
    to_body = body.basis.transposed()
    for frame in frames:
        scene.frame_set(int(math.floor(frame)), subframe=frame - math.floor(frame))
        deps = bpy.context.evaluated_depsgraph_get()
        rig = body.rig.evaluated_get(deps)
        pose = {}
        for human, name in body.map.items():
            world = rig.matrix_world @ rig.pose.bones[name].matrix
            delta = rotation(world) @ rotation(body.rest[human]).transposed()
            pose[human] = (to_body @ world.translation, to_body @ delta @ body.basis)
        out.append(pose)
    return out


def retarget(source, target, poses, fps):
    _, heading = footing(source, poses, fps)
    hip_width = (target.local['LeftUpperLeg'].x - target.local['RightUpperLeg'].x) / 2 - (source.local['LeftUpperLeg'].x - source.local['RightUpperLeg'].x) / 2 * target.leg / source.leg
    scale = target.leg / source.leg
    shared = [h for h in target.map if h in source.map]
    order = sorted(shared, key=lambda h: len(list(chain(target.rig.data.bones[target.map[h]]))))
    home = source.local['Hips']
    # Where the source stands relative to its own rest hips, horizontally; heights stay relative to the ankles.
    first = Vector((home.x, home.y, 0))
    stats = {'unreachable': 0, 'maximumShortfall': 0.0, 'pelvisLowered': 0.0, 'pelvisRaised': 0.0}
    to_rest = {h: source.frame[h] @ target.frame[h].transposed() for h in shared}
    # Hip height follows the legs, so a longer torso never lifts the feet.
    gap = lambda body: body.local['Hips'].z - (body.local['LeftUpperLeg'].z + body.local['RightUpperLeg'].z) / 2
    low = {s: min(p[s + 'Foot'][0].z for p in poses) for s in SIDES}
    plans = []
    for index, pose in enumerate(poses):
        def place(point):
            p = point - first
            return Vector((p.x * scale + target.local['Hips'].x, p.y * scale + target.local['Hips'].y, target.ankle + (point.z - source.ankle) * scale))
        # The limb frame reached by the source, rebuilt on the target's own rest frame.
        wanted = {h: pose[h][1] @ to_rest[h] for h in shared}
        hips = place(pose['Hips'][0])
        hips.z += gap(target) - gap(source) * scale
        legs = {}
        for side in SIDES:
            part = lambda name: target.local[side + name]
            hip = wanted['Hips'] @ (part('UpperLeg') - target.local['Hips'])
            upper, lower = part('LowerLeg') - part('UpperLeg'), part('Foot') - part('LowerLeg')
            # A wider pelvis stands wider; the offset keeps its direction while that foot is planted.
            angle = heading[side][index]
            grounded = place(pose[side + 'Foot'][0]) + Vector((math.cos(angle), math.sin(angle), 0)) * hip_width * (1 if side == 'Left' else -1)
            # Near the ground the foot's path matters; high swings and kicks keep the leg's own shape.
            shaped = hip + wanted[side + 'UpperLeg'] @ upper + wanted[side + 'LowerLeg'] @ lower
            height = (pose[side + 'Foot'][0].z - low[side]) / source.leg
            swing = min(1, max(0, (height - .08) / .22))
            swing = swing * swing * (3 - 2 * swing)
            thigh, shin = (pose[side + 'LowerLeg'][0] - pose[side + 'UpperLeg'][0]).normalized(), (pose[side + 'Foot'][0] - pose[side + 'LowerLeg'][0]).normalized()
            bend = math.degrees(math.acos(max(-1, min(1, thigh.dot(shin)))))
            span = (pose[side + 'Foot'][0] - pose[side + 'UpperLeg'][0]).normalized()
            knee = thigh - span * thigh.dot(span)
            forward = wanted[side + 'UpperLeg'] @ Vector((0, 1, 0))
            # A nearly straight source knee has no reliable bend plane; the thigh's own front does.
            weight = min(1, max(0, (bend - 2) / 8))
            pole = (knee.normalized() if knee.length > 1e-6 else forward) * weight + forward * (1 - weight)
            legs[side] = (hip, upper.length, lower.length, grounded, shaped, swing, pole)
        plans.append((hips, wanted, legs))
    # Lower the pelvis smoothly where both planted feet would otherwise be out of reach.
    need, lift = [], []
    for hips, wanted, legs in plans:
        drop = 0.0
        for hip, upper, lower, grounded, shaped, swing, pole in legs.values():
            start = hips + hip
            goal = grounded.lerp(start + (shaped - hip), swing)
            flat = math.hypot(goal.x - start.x, goal.y - start.y)
            reach = (upper + lower) * .999
            if flat < reach:
                drop = max(drop, start.z - goal.z - math.sqrt(reach * reach - flat * flat))
        need.append(min(max(0.0, drop), .2 * target.leg))
        rise = 0.0
        for hip, upper, lower, grounded, shaped, swing, pole in legs.values():
            start = hips + hip
            goal = grounded.lerp(start + (shaped - hip), swing)
            flat = math.hypot(goal.x - start.x, goal.y - start.y)
            # Legs with uneven halves cannot fold this far (the knee would turn past its limit): stay a little higher.
            shortest = math.sqrt(upper * upper + lower * lower - 2 * upper * lower * math.cos(math.radians(40)))
            if flat < shortest:
                rise = max(rise, math.sqrt(shortest * shortest - flat * flat) - (start.z - goal.z))
        lift.append(min(max(0.0, rise), .4 * target.leg))
    radius = max(2, int(round(fps * .1)))
    window = lambda values, i: values[max(0, i - radius):i + radius + 1]
    def smooth(values):
        wide = [max(window(values, i)) for i in range(len(values))]
        return [sum(window(wide, i)) / len(window(wide, i)) for i in range(len(wide))]
    lowered = [a - b for a, b in zip(smooth(need), smooth(lift))]
    result = []
    for (hips, wanted, plan), drop in zip(plans, lowered):
        hips = hips - Vector((0, 0, drop))
        stats['pelvisLowered'] = max(stats['pelvisLowered'], drop / target.leg)
        stats['pelvisRaised'] = max(stats['pelvisRaised'], -drop / target.leg)
        legs = {}
        for side, (hip, upper, lower, grounded, shaped, swing, pole) in plan.items():
            start = hips + hip
            goal = grounded.lerp(start + (shaped - hip), swing)
            if goal.z < target.ankle and swing > 0:
                goal.z = max(goal.z, min(grounded.z, target.ankle))
            knee, ankle, short = solve_leg(start, goal, upper, lower, pole)
            if short > .01 * target.leg:
                stats['unreachable'] += 1
                stats['maximumShortfall'] = max(stats['maximumShortfall'], short / target.leg)
            legs[side] = (start, knee, ankle)
        result.append((hips, wanted, legs))
    return result, order, scale, stats


def swing_to(current, desired):
    return current.rotation_difference(desired).to_matrix()


def apply(target, solved, order, name, fps):
    rig, scene = target.rig, bpy.context.scene
    rig.animation_data_create()
    action = bpy.data.actions.new(name)
    action.use_fake_user = True
    rig.animation_data.action = action
    for bone in rig.pose.bones:
        bone.rotation_mode = 'QUATERNION'
        bone.matrix_basis = Matrix.Identity(4)
    inverse = rig.matrix_world.inverted()
    basis = target.basis
    previous = {}
    for index, (hips, wanted, legs) in enumerate(solved):
        frame = index + 1
        for bone in rig.pose.bones:
            bone.matrix_basis = Matrix.Identity(4)
        bpy.context.view_layer.update()
        for human in order:
            bone = rig.pose.bones[target.map[human]]
            world = basis @ wanted[human] @ basis.transposed()
            part = re.sub('^(Left|Right)', '', human)
            side = human[:-len(part)]
            if side in legs and part in ('UpperLeg', 'LowerLeg'):
                hip, knee, ankle = legs[side]
                start, end = (hip, knee) if part == 'UpperLeg' else (knee, ankle)
                child = side + ('LowerLeg' if part == 'UpperLeg' else 'Foot')
                rest_direction = basis @ (target.local[child] - target.local[human])
                world = swing_to((world @ rest_direction).normalized(), (basis @ (end - start)).normalized()) @ world
            rest = rotation(target.rest[human])
            matrix = (world @ rest).to_4x4()
            head = rig.matrix_world @ bone.matrix.translation
            if human == 'Hips':
                head = basis @ hips
            matrix.translation = head
            local = inverse @ matrix
            # Pose space keeps the bone's own scale; only rotation (and hip location) is authored.
            local = Matrix.LocRotScale(local.translation, local.to_quaternion(), Vector((1, 1, 1)))
            bone.matrix = local
            if human != 'Hips':
                bone.location = (0, 0, 0)
            bone.scale = (1, 1, 1)
            q = bone.rotation_quaternion
            if human in previous and previous[human].dot(q) < 0:
                bone.rotation_quaternion = -q
            previous[human] = bone.rotation_quaternion.copy()
            bone.keyframe_insert('rotation_quaternion', frame=frame, group=bone.name)
            if human == 'Hips':
                bone.keyframe_insert('location', frame=frame, group=bone.name)
            bpy.context.view_layer.update()
    scene.render.fps = int(round(fps))
    scene.render.fps_base = 1
    scene.frame_start, scene.frame_end = 1, len(solved)
    return action


def measure(source, target, frames, fps, scale, source_poses):
    """Compares what was authored with what the source did, in centimeters and degrees of the target."""
    meters = target.leg / .9  # normalized so a typical 0.9 m leg reads in real centimeters
    posed = sample(target, range(1, len(frames) + 1))
    limbs = {}
    for side in SIDES:
        for a, b in (('UpperArm', 'LowerArm'), ('LowerArm', 'Hand'), ('UpperLeg', 'LowerLeg'), ('LowerLeg', 'Foot')):
            errors = []
            for s, t in zip(source_poses, posed):
                u = (s[side + b][0] - s[side + a][0]).normalized()
                v = (t[side + b][0] - t[side + a][0]).normalized()
                errors.append(math.degrees(math.acos(max(-1, min(1, u.dot(v))))))
            limbs[side + a] = {'mean': sum(errors) / len(errors), 'max': max(errors)}
    feet = {}
    planted, _ = footing(source, source_poses, fps)
    for side in SIDES:
        slide_s, slide_t, count, height = 0.0, 0.0, 0, 0.0
        for i in range(1, len(frames)):
            if planted[side][i - 1] and planted[side][i]:
                count += 1
                a, b = source_poses[i - 1][side + 'Foot'][0], source_poses[i][side + 'Foot'][0]
                c, d = posed[i - 1][side + 'Foot'][0], posed[i][side + 'Foot'][0]
                slide_s += Vector((b.x - a.x, b.y - a.y)).length * scale
                slide_t += Vector((d.x - c.x, d.y - c.y)).length
        below = 0.0
        for i, (s, t) in enumerate(zip(source_poses, posed)):
            if planted[side][i]:
                height = max(height, abs((t[side + 'Foot'][0].z - target.ankle) - (s[side + 'Foot'][0].z - source.ankle) * scale))
            below = max(below, min(0, (s[side + 'Foot'][0].z - source.ankle) * scale) - (t[side + 'Foot'][0].z - target.ankle))
        feet[side] = {'plantedFrames': count, 'sourceSlideCm': slide_s / meters * 100, 'targetSlideCm': slide_t / meters * 100, 'plantedHeightErrorCm': height / meters * 100, 'belowGroundCm': below / meters * 100}
    flips = 0
    for human in target.map:
        for a, b in zip(posed, posed[1:]):
            angle = math.degrees(a[human][1].to_quaternion().rotation_difference(b[human][1].to_quaternion()).angle)
            angle = min(angle, 360 - angle)
            flips += angle > 75
    source_flips = sum(min(v, 360 - v) > 75 for human in source.map for a, b in zip(source_poses, source_poses[1:])
                       for v in [math.degrees(a[human][1].to_quaternion().rotation_difference(b[human][1].to_quaternion()).angle)])
    return {'limbDirectionDegrees': limbs, 'feet': feet, 'suddenTurns': {'source': source_flips, 'target': flips}}


def load(path):
    before = set(bpy.data.objects)
    actions = set(bpy.data.actions)
    suffix = Path(path).suffix.lower()
    if suffix in ('.fbx', '.glb', '.gltf'):
        try:
            if suffix == '.fbx':
                bpy.ops.import_scene.fbx(filepath=str(path), use_image_search=False)
            else:
                bpy.ops.import_scene.gltf(filepath=str(path))
        except RuntimeError as error:
            reason = str(error).strip().splitlines()
            raise RetargetError('Blender가 이 파일을 열지 못했습니다(' + (next((x for x in reversed(reason) if 'Error' in x), reason[-1]) if reason else '') [:200] + '). 표정이 없는 몸 파일이나 GLB로 다시 내보내 보세요.')
    elif suffix == '.blend':
        with bpy.data.libraries.load(str(path), link=False) as (available, loaded):
            loaded.scenes = list(available.scenes)[:1]
            loaded.actions = list(available.actions)
        for scene in loaded.scenes:
            bpy.context.scene.render.fps, bpy.context.scene.render.fps_base = scene.render.fps, scene.render.fps_base
            for obj in list(scene.objects):
                bpy.context.scene.collection.objects.link(obj)
            bpy.data.scenes.remove(scene)
    else:
        raise RetargetError('FBX·GLB·BLEND 파일만 사용할 수 있습니다.')
    bpy.context.view_layer.update()
    objects = [o for o in bpy.data.objects if o not in before]
    rigs = [o for o in objects if o.type == 'ARMATURE']
    if len(rigs) != 1:
        raise RetargetError(f'뼈대가 하나인 파일이 필요합니다. 찾은 뼈대: {len(rigs)}개')
    return objects, rigs[0], [a for a in bpy.data.actions if a not in actions]


def referenced(motion_rig, mapping, path, span):
    """Rest pose from the character the motion was made for. Same bone names and sizes are required."""
    objects, rig, actions = load(path)
    names = [motion_rig.data.bones[b] for b in mapping.values()]
    missing = [b.name for b in names if b.name not in rig.data.bones]
    if missing:
        raise RetargetError('기준 캐릭터의 뼈 이름이 동작 파일과 다릅니다: ' + ', '.join(missing[:6]))
    joint = lambda r, h: (r.matrix_world @ r.data.bones[mapping[h]].matrix_local).translation
    for s in SIDES:
        for a, b in (('UpperArm', 'LowerArm'), ('LowerArm', 'Hand'), ('UpperLeg', 'LowerLeg'), ('LowerLeg', 'Foot')):
            u, v = ((joint(r, s + b) - joint(r, s + a)).length for r in (motion_rig, rig))
            if abs(u - v) > .03 * max(u, v):
                raise RetargetError(f'기준 캐릭터의 몸 크기가 동작 파일과 다릅니다: {mapping[s + a]}')
    # The same skeleton can be written with other file axes. Only quarter turns are tried: the upright direction is
    # unmistakable over a whole motion, and a wrong heading would only turn the finished motion as a whole.
    standing = Body(rig, mapping, '기준 캐릭터')
    ups, lefts = [], []
    for i in range(24):
        bpy.context.scene.frame_set(int(round(span[0] + (span[1] - span[0]) * i / 23)))
        pose = motion_rig.evaluated_get(bpy.context.evaluated_depsgraph_get())
        at = lambda h: (pose.matrix_world @ pose.pose.bones[mapping[h]].matrix).translation
        # Head above feet stays upright through crouches and leans, unlike the spine.
        ups.append((at('Head') - (at('LeftFoot') + at('RightFoot')) / 2).normalized())
        lefts.append((at('LeftUpperLeg') - at('RightUpperLeg')).normalized() + (at('LeftUpperArm') - at('RightUpperArm')).normalized())
    up, left = sum(ups, Vector()) / len(ups), sum(lefts, Vector()) / len(lefts)
    options = []
    for x in range(3):
        for y in range(3):
            for i in (1, -1):
                for k in (1, -1):
                    if x != y:
                        u, v = Vector((0, 0, 0)), Vector((0, 0, 0))
                        u[x], v[y] = i, k
                        m = Matrix((u, v, u.cross(v))).transposed()
                        options.append(((m @ standing.basis.col[2]).dot(up), (m @ standing.basis.col[0]).dot(left), m))
    best = max(options, key=lambda o: o[0])
    axis = best[2] @ standing.basis.col[2]
    same = [o for o in options if (o[2] @ standing.basis.col[2]).dot(axis) > .9]
    other = max(o[0] for o in options if (o[2] @ standing.basis.col[2]).dot(axis) < .5)
    if best[0] < .6 or best[0] - other < .15:
        raise RetargetError('동작에서 몸이 서 있는 방향을 확인할 수 없어 기준 캐릭터와 맞출 수 없습니다.')
    turn = max(same, key=lambda o: o[1])[2]
    rest = {h: turn.to_4x4() @ rig.matrix_world @ rig.data.bones[b].matrix_local for h, b in mapping.items()}
    for obj in objects:
        bpy.data.objects.remove(obj, do_unlink=True)
    for action in actions:
        bpy.data.actions.remove(action)
    return rest


def starts_at_rest(rig, mapping, frame):
    """Animation-only exports often store their first frame as the rest pose, which is then no reference at all."""
    bpy.context.scene.frame_set(int(math.floor(frame)), subframe=frame - math.floor(frame))
    posed = rig.evaluated_get(bpy.context.evaluated_depsgraph_get())
    for name in mapping.values():
        a, b = posed.pose.bones[name].matrix.to_quaternion(), rig.data.bones[name].matrix_local.to_quaternion()
        angle = math.degrees(a.rotation_difference(b).angle)
        if min(angle, 360 - angle) > .5:
            return False
    return True


def footing(source, poses, fps):
    """Planted frames of each foot, and the pelvis heading its sideways offset uses (constant while planted)."""
    heading = []
    for pose in poses:
        side = pose['LeftUpperLeg'][0] - pose['RightUpperLeg'][0]
        angle = math.atan2(side.y, side.x)
        if heading:
            angle += round((heading[-1] - angle) / math.tau) * math.tau
        heading.append(angle)
    planted, held = {}, {}
    for s in SIDES:
        points = [p[s + 'Foot'][0] for p in poses]
        low = min(p.z for p in points)
        limit = .4 * source.leg / fps
        steps = [9e9] + [(b - a).length for a, b in zip(points, points[1:])] + [9e9]
        flags = [p.z - low < .04 * source.leg and min(steps[i], steps[i + 1]) < limit for i, p in enumerate(points)]
        runs, i = [], 0
        while i < len(flags):
            j = i
            while j < len(flags) and flags[j]:
                j += 1
            if j - i >= 2:
                runs.append((i, j - 1))
            i = max(j, i + 1)
        planted[s] = [any(a <= k <= b for a, b in runs) for k in range(len(flags))]
        keys = [(k, sum(heading[a:b + 1]) / (b - a + 1)) for a, b in runs for k in (a, b)]
        if not keys:
            held[s] = heading
            continue
        out = []
        for k in range(len(flags)):
            before = [x for x in keys if x[0] <= k]
            after = [x for x in keys if x[0] >= k]
            if before and after:
                (a, u), (b, v) = before[-1], after[0]
                out.append(u if a == b else u + (v - u) * (k - a) / (b - a))
            else:
                out.append(before[-1][1] if before else after[0][1])
        held[s] = out
    return planted, held


def main():
    request = json.loads(Path(sys.argv[sys.argv.index('--') + 1]).read_text(encoding='utf-8-sig'))
    report = {'schemaVersion': 1, 'nonce': request.get('nonce'), 'ok': False}
    try:
        for key in ('motion', 'target'):
            if request.get(key + 'Sha256') and sha(request[key]) != request[key + 'Sha256']:
                raise RetargetError('고정한 원본 파일이 달라졌습니다.')
        bpy.ops.wm.read_factory_settings(use_empty=True)
        target_objects, target_rig, _ = load(request['target'])
        mapping = {b['humanName']: b['boneName'] for b in request['humanBones']} if request.get('humanBones') else detect(target_rig)
        target_rig.animation_data_clear()
        # The bones are authored directly; live constraints and drivers would move them again.
        muted = [f'{bone.name}:{c.name}' for bone in target_rig.pose.bones for c in bone.constraints if not c.mute]
        for bone in target_rig.pose.bones:
            for c in bone.constraints:
                c.mute = True
        for bone in target_rig.pose.bones:
            bone.matrix_basis = Matrix.Identity(4)
        bpy.context.view_layer.update()
        target = Body(target_rig, {h: b for h, b in mapping.items() if b in target_rig.data.bones}, '대상 리그')
        motion_objects, motion_rig, actions = load(request['motion'])
        motion_fps = bpy.context.scene.render.fps / bpy.context.scene.render.fps_base
        motion_map = detect(motion_rig)
        check(motion_rig, motion_map, '동작 파일')
        if request.get('actionName'):
            actions = [a for a in actions if a.name == request['actionName']]
        current = motion_rig.animation_data.action if motion_rig.animation_data else None
        action = current if current in actions else (actions[0] if len(actions) == 1 else None)
        if action is None:
            raise RetargetError('동작이 하나인 파일이 필요합니다. 찾은 동작: ' + (', '.join(a.name for a in actions)[:300] or '없음'))
        if motion_rig.animation_data is None:
            motion_rig.animation_data_create()
        if motion_rig.animation_data.action != action:
            motion_rig.animation_data.action = action
            if hasattr(action, 'slots') and len(action.slots):
                motion_rig.animation_data.action_slot = action.slots[0]
        source = Body(motion_rig, motion_map, '동작 파일', referenced(motion_rig, motion_map, request['reference'], action.frame_range) if request.get('reference') else None)
        bare = not request.get('reference') and not any(o.type == 'MESH' for o in motion_objects) and starts_at_rest(motion_rig, motion_map, action.frame_range[0])
        for body, strict, advice in ((target, False, '서 있는 기본 자세의 리그를 채택하세요.'), (source, bare, '기준 캐릭터 파일(이 동작의 원래 캐릭터)을 함께 선택하세요.')):
            reason = body.neutral(strict)
            if reason:
                raise RetargetError(f'{advice} {body.label}의 기본 자세를 기준으로 쓸 수 없습니다({reason}).')
        start, end = action.frame_range
        fps = float(request.get('fps') or motion_fps)
        count = max(2, int(round((end - start) / motion_fps * fps)) + 1)
        if count > 3000:
            raise RetargetError('동작이 너무 깁니다. 3000프레임 이하로 나누세요.')
        frames = [start + (end - start) * i / (count - 1) for i in range(count)]
        poses = sample(source, frames)
        if max((p['Head'][0] - (p['LeftFoot'][0] + p['RightFoot'][0]) / 2).normalized().z for p in poses) < .5:
            raise RetargetError('동작에서 몸이 한 번도 서 있지 않아 위쪽 방향을 확인할 수 없습니다.')
        # In-place removes the travel before anything is solved or measured, so both sides are compared alike.
        if request.get('inPlace'):
            travel = poses[-1]['Hips'][0] - poses[0]['Hips'][0]
            for i, pose in enumerate(poses):
                drift = Vector((travel.x, travel.y, 0)) * (i / max(1, len(poses) - 1))
                for human in pose:
                    pose[human] = (pose[human][0] - drift, pose[human][1])
        solved, order, scale, stats = retarget(source, target, poses, fps)
        for obj in motion_objects:
            bpy.data.objects.remove(obj, do_unlink=True)
        for item in {*bpy.data.actions}:
            bpy.data.actions.remove(item)
        name = request.get('clipName') or 'Retargeted'
        apply(target, solved, order, name, fps)
        report.update({'ok': True, 'clipName': name, 'frames': count, 'fps': fps, 'seconds': (count - 1) / fps, 'scale': scale, **stats,
                       'mapping': {h: [source.map[h], target.map[h]] for h in order},
                       'mutedConstraints': muted, 'unmappedTarget': sorted(h for h in target.map if h not in source.map),
                       'quality': measure(source, target, frames, fps, scale, poses), 'blenderVersion': bpy.app.version_string})
        output = Path(request['output'])
        output.mkdir(parents=True, exist_ok=True)
        bpy.context.scene.frame_set(1)
        bpy.context.preferences.filepaths.save_version = 0
        bpy.data.orphans_purge(do_recursive=True)
        bpy.ops.wm.save_as_mainfile(filepath=str(output / 'asset.blend'), compress=False)
        bpy.ops.object.select_all(action='DESELECT')
        for obj in target_objects:
            if obj.type in ('ARMATURE', 'MESH', 'EMPTY'):
                obj.hide_set(False)
                obj.select_set(True)
        bpy.ops.export_scene.fbx(filepath=str(output / 'asset.fbx'), use_selection=True, object_types={'ARMATURE', 'MESH', 'EMPTY'}, add_leaf_bones=False, bake_anim=True, bake_anim_use_all_actions=True,
                                 bake_anim_use_nla_strips=False, bake_anim_simplify_factor=0, path_mode='COPY', embed_textures=True, use_armature_deform_only=False)
        bpy.ops.export_scene.gltf(filepath=str(output / 'asset.glb'), export_format='GLB', use_selection=True, export_animations=True, export_animation_mode='ACTIONS')
        report['files'] = {f: {'sha256': sha(output / f), 'bytes': (output / f).stat().st_size} for f in ('asset.blend', 'asset.fbx', 'asset.glb')}
        for key in ('motion', 'target'):
            if request.get(key + 'Sha256') and sha(request[key]) != request[key + 'Sha256']:
                raise RetargetError('원본 파일이 실행 중 달라졌습니다.')
    except RetargetError as error:
        report.update({'ok': False, 'error': str(error)})
    Path(request['report']).write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding='utf-8')


if __name__ == '__main__':
    main()
