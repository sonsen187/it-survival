import bpy, math, re
from mathutils import Euler

bpy.ops.wm.open_mainfile(filepath=r"D:/fun/it-survival/.tmp/blender/wuxia_male.blend")
arm = [o for o in bpy.data.objects if o.type == 'ARMATURE'][0]
for o in bpy.data.objects:
    if o.animation_data:
        o.animation_data_clear()
arm.animation_data_create()
scene = bpy.context.scene
scene.render.fps = 24

# Import the animation libraries for their actions, then drop their objects.
before = set(bpy.data.objects)
for path in [
    r"D:/fun/it-survival/.tmp/unpacked/ual1/Universal Animation Library[Standard]/Unreal-Godot/UAL1_Standard.glb",
    r"D:/fun/it-survival/.tmp/unpacked/ual2/Universal Animation Library 2[Standard]/Unreal-Godot/UAL2_Standard.glb",
]:
    bpy.ops.import_scene.gltf(filepath=path)
for o in set(bpy.data.objects) - before:
    bpy.data.objects.remove(o, do_unlink=True)
print('actions', len(bpy.data.actions))


def base(n):
    return re.sub(r'_Armature\.\d+$', '', n)


byname = {}
for a in bpy.data.actions:
    byname.setdefault(base(a.name), a)
print('base count', len(byname))

# Capture a natural idle pose for the bones the kicks do not animate.
idle = byname['Idle_Loop']
for p in arm.pose.bones:
    p.rotation_mode = 'QUATERNION'
arm.animation_data.action = idle
scene.frame_set(1)
bpy.context.view_layer.update()
idle_pose = {p.name: p.rotation_quaternion.copy() for p in arm.pose.bones}
arm.animation_data.action = None


def set_pose(overrides):
    for p in arm.pose.bones:
        p.rotation_mode = 'QUATERNION'
        q = idle_pose[p.name].copy()
        if p.name in overrides:
            q = Euler([math.radians(v) for v in overrides[p.name]], 'XYZ').to_quaternion()
        p.rotation_quaternion = q


def kick(name, frames):
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    arm.animation_data.action = act
    for f, overrides in frames:
        set_pose(overrides)
        for p in arm.pose.bones:
            p.keyframe_insert('rotation_quaternion', frame=f)
    arm.animation_data.action = None
    return act


kick('Kick_Side', [
    (1, {'root': (0, 0, 0), 'thigh_r': (0, 0, 0), 'calf_r': (0, 0, 0), 'foot_r': (0, 0, 0), 'spine_02': (0, 0, 0)}),
    (5, {'root': (0, 0, 35), 'thigh_r': (-15, 0, 65), 'calf_r': (80, 0, 0), 'spine_02': (0, 0, -12)}),
    (9, {'root': (0, 0, 35), 'thigh_r': (-10, 0, 82), 'calf_r': (5, 0, 0), 'foot_r': (-20, 0, 0), 'spine_02': (0, 0, -18)}),
    (13, {'root': (0, 0, 35), 'thigh_r': (-10, 0, 82), 'calf_r': (5, 0, 0), 'foot_r': (-20, 0, 0), 'spine_02': (0, 0, -18)}),
    (17, {'root': (0, 0, 0), 'thigh_r': (0, 0, 0), 'calf_r': (0, 0, 0), 'foot_r': (0, 0, 0), 'spine_02': (0, 0, 0)}),
])
kick('Kick_Spin', [
    (1, {'root': (0, 0, 0), 'thigh_r': (0, 0, 0), 'calf_r': (0, 0, 0)}),
    (4, {'root': (0, 0, -30), 'thigh_r': (-20, 0, 20), 'calf_r': (30, 0, 0)}),
    (8, {'root': (0, 0, 30), 'thigh_r': (-60, 0, 25), 'calf_r': (10, 0, 0)}),
    (10, {'root': (0, 0, 90), 'thigh_r': (-75, 0, 25), 'calf_r': (0, 0, 0)}),
    (12, {'root': (0, 0, 150), 'thigh_r': (-80, 0, 20), 'calf_r': (0, 0, 0)}),
    (14, {'root': (0, 0, 240), 'thigh_r': (-80, 0, 20), 'calf_r': (0, 0, 0)}),
    (16, {'root': (0, 0, 330), 'thigh_r': (-60, 0, 10), 'calf_r': (10, 0, 0)}),
    (18, {'root': (0, 0, 360), 'thigh_r': (-20, 0, 0), 'calf_r': (20, 0, 0)}),
    (20, {'root': (0, 0, 360), 'thigh_r': (0, 0, 0), 'calf_r': (0, 0, 0)}),
])

keep = [
    'Idle_Loop', 'Idle_No_Loop', 'Jog_Fwd_Loop', 'Sprint_Loop', 'Walk_Loop',
    'Punch_Jab', 'Punch_Cross', 'Kick_Side', 'Kick_Spin',
    'Hit_Chest', 'Hit_Knockback', 'Death01', 'PickUp_Table', 'Consume',
    'Sword_Idle', 'Sword_Regular_A', 'Sword_Regular_B', 'Sword_Regular_C',
    'Sword_Regular_Combo', 'Sword_Heavy_Combo', 'Sword_Dash', 'Sword_Block',
    'Spell_Simple_Shoot',
]

arm.animation_data.action = None
for t in list(arm.animation_data.nla_tracks):
    arm.animation_data.nla_tracks.remove(t)
missing = []
for name in keep:
    act = byname.get(name) if name not in ('Kick_Side', 'Kick_Spin') else bpy.data.actions.get(name)
    if not act:
        missing.append(name)
        continue
    track = arm.animation_data.nla_tracks.new()
    track.name = name
    strip = track.strips.new(name, 1, act)
    strip.name = name
    track.mute = False
print('missing', missing)
print('tracks', len(arm.animation_data.nla_tracks))

bpy.ops.object.select_all(action='DESELECT')
arm.select_set(True)
bpy.context.view_layer.objects.active = arm
bpy.ops.export_scene.gltf(
    filepath=r"D:/fun/it-survival/apps/client/public/models/wuxia_anims.glb",
    export_format='GLB', use_selection=True,
    export_animations=True, export_animation_mode='NLA_TRACKS',
    export_force_sampling=True, export_nla_strips=True,
    export_apply=False, export_optimize_animation_size=True,
    export_anim_single_armature=True,
)
print('exported')
