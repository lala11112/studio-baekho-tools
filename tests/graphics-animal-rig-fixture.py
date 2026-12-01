"""animal <out.blend>: a simple four-legged test body.  action <in.blend> <out.blend>: a two-bone test clip."""
import bpy, sys, math
from mathutils import Quaternion, Vector
args = sys.argv[sys.argv.index('--') + 1:]
if args[0] == 'animal':
    bpy.ops.wm.read_homefile(use_empty=True)
    hind = [((.12, .42, .62), .12), ((.13, .34, .40), .07), ((.13, .50, .24), .045), ((.13, .48, .06), .04), ((.13, .40, .03), .035)]
    fore = [((.12, -.30, .66), .11), ((.13, -.24, .44), .06), ((.13, -.28, .18), .04), ((.13, -.28, .06), .04), ((.13, -.36, .03), .035)]
    ear = [((.07, -.58, 1.02), .04), ((.11, -.56, 1.18), .02)]
    mirror = lambda chain: [((-p[0], p[1], p[2]), r) for p, r in chain]
    body = [[((0, .45, .66), .15), ((0, .1, .66), .15), ((0, -.3, .68), .17)], [((0, -.36, .74), .12), ((0, -.5, .94), .10)], [((0, -.54, .96), .12), ((0, -.78, .88), .06)], [((0, .52, .74), .05), ((0, .85, .9), .025)]]
    parts = []
    for chain in body + [hind, mirror(hind), fore, mirror(fore), ear, mirror(ear)]:
        for (a, ra), (b, rb) in zip(chain, chain[1:]):
            a, b = Vector(a), Vector(b); n = max(2, int((b - a).length / .03))
            for i in range(n + 1):
                bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=ra + (rb - ra) * i / n, location=a.lerp(b, i / n)); parts.append(bpy.context.object)
    bpy.ops.object.select_all(action='DESELECT')
    for o in parts: o.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]; bpy.ops.object.join()
    o = bpy.context.object; m = o.modifiers.new('r', 'REMESH'); m.mode = 'VOXEL'; m.voxel_size = .025
    bpy.ops.object.modifier_apply(modifier='r'); bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    # One eye that never touches the head.
    bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=6, radius=.02, location=(.15, -.62, .96)); eye = bpy.context.object
    bpy.ops.object.select_all(action='DESELECT'); eye.select_set(True); o.select_set(True); bpy.context.view_layer.objects.active = o; bpy.ops.object.join()
    o.name = 'animal'; o['partsmith_id'] = 'mesh-animal'; o.data.uv_layers.new(name='UVMap')
    material = bpy.data.materials.new('animal'); o.data.materials.append(material)
    # The front faces +X here, so the worker must turn the copy without touching the original.
    for v in o.data.vertices: v.co = Vector((-v.co.y, v.co.x, v.co.z))
    bpy.ops.wm.save_as_mainfile(filepath=args[1])
else:
    bpy.ops.wm.open_mainfile(filepath=args[1], load_ui=False)
    rig = next(o for o in bpy.context.scene.objects if o.type == 'ARMATURE')
    action = bpy.data.actions.new('Idle'); rig.animation_data_create(); rig.animation_data.action = action
    for frame, amount in ((1, 0), (16, 1), (31, 0)):
        for bone, angle in (('Spine', 8), ('HindLower.L', 20), ('EarBase.R', 25)):
            pose = rig.pose.bones[bone]; pose.rotation_quaternion = Quaternion((1, 0, 0), math.radians(angle) * amount)
            pose.keyframe_insert('rotation_quaternion', frame=frame)
    scene = bpy.context.scene; scene.frame_start, scene.frame_end, scene.render.fps, scene.render.fps_base = 1, 31, 30, 1
    scene.frame_set(1)
    bpy.ops.wm.save_as_mainfile(filepath=args[2])
