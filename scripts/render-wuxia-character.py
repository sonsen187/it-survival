import bpy, os
from mathutils import Vector

BLEND = r"D:/fun/it-survival/.tmp/blender/wuxia_male.blend"
OUT = r"D:/fun/it-survival/.tmp/renders"
bpy.ops.wm.open_mainfile(filepath=BLEND)
scene = bpy.context.scene
scene.render.engine = 'BLENDER_EEVEE_NEXT'
scene.render.resolution_x = 720
scene.render.resolution_y = 900
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'PNG'
scene.eevee.taa_render_samples = 16

world = bpy.data.worlds.new('W')
scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes.get('Background')
bg.inputs[0].default_value = (0.09, 0.10, 0.12, 1)
bg.inputs[1].default_value = 1.0

# lights
l = bpy.data.lights.new('Key', 'AREA'); l.energy = 450; l.size = 3
key = bpy.data.objects.new('Key', l); scene.collection.objects.link(key)
key.location = (2.2, -3.0, 3.2)
key.rotation_euler = (Vector((0,0,1.0)) - key.location).to_track_quat('-Z','Y').to_euler()
l2 = bpy.data.lights.new('Fill', 'AREA'); l2.energy = 140; l2.size = 4
fill = bpy.data.objects.new('Fill', l2); scene.collection.objects.link(fill)
fill.location = (-2.8, -1.5, 2.2)
fill.rotation_euler = (Vector((0,0,1.0)) - fill.location).to_track_quat('-Z','Y').to_euler()

arm = [o for o in bpy.data.objects if o.type == 'ARMATURE'][0]
act = next((a for a in bpy.data.actions if a.name.startswith('Idle_Loop')), None) or next((a for a in bpy.data.actions if a.name.startswith('Idle_No_Loop')), None)
if act:
    arm.animation_data_create()
    arm.animation_data.action = act
    scene.frame_set(1)
    print('pose action', act.name)

cam_data = bpy.data.cameras.new('Cam'); cam_data.type = 'ORTHO'; cam_data.ortho_scale = 2.05
cam = bpy.data.objects.new('Cam', cam_data); scene.collection.objects.link(cam)
scene.camera = cam
target = Vector((0, 0, 0.95))
def shoot(name, loc):
    cam.location = Vector(loc)
    cam.rotation_euler = (target - cam.location).to_track_quat('-Z','Y').to_euler()
    scene.render.filepath = os.path.join(OUT, name + '.png')
    bpy.ops.render.render(write_still=True)
shoot('front', (0, -4, 1.0))
shoot('side', (4, 0, 1.0))
shoot('back', (0, 4, 1.0))
print('done')
