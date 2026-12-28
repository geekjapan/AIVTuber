import math
from pathlib import Path
import runpy
import sys
from tempfile import TemporaryDirectory

import bpy

root = Path(__file__).resolve().parents[1]
if not bpy.app.background or bpy.data.filepath:
    raise RuntimeError("Use Blender --background --factory-startup without opening a project")
target = Path(sys.argv[sys.argv.index("--") + 1]).absolute()
if target.suffix != ".vrm" or target.exists() or target.is_symlink():
    raise ValueError("Choose a new .vrm path")
target.parent.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(root / "upstream/VRM-Addon-for-Blender/src"))
bpy.ops.preferences.addon_enable(module="io_scene_vrm")
scene = bpy.data.scenes.new("Orbit")
bpy.context.window.scene = scene
data = bpy.data.armatures.new("OrbitSkeleton")
rig = bpy.data.objects.new("Orbit", data)
scene.collection.objects.link(rig)
bpy.context.view_layer.objects.active = rig
bpy.ops.object.mode_set(mode="EDIT")
joints = {"hips": (None, 0, .54), "spine": ("hips", 0, .65), "head": ("spine", 0, 1.02)}
for side, sign in [("left", 1), ("right", -1)]:
    for part, parent, x, z in [
        ("upper_arm", "spine", .22, .86), ("lower_arm", side + "_upper_arm", .46, .86),
        ("hand", side + "_lower_arm", .68, .86), ("upper_leg", "hips", .11, .51),
        ("lower_leg", side + "_upper_leg", .11, .31), ("foot", side + "_lower_leg", .11, .10),
    ]:
        joints[side + "_" + part] = (parent, x*sign, z)
for name, (parent, x, z) in joints.items():
    bone = data.edit_bones.new(name)
    bone.head, bone.tail = (x, 0, z), (x, .05, z)
    if parent:
        bone.parent = data.edit_bones[parent]
bpy.ops.object.mode_set(mode="OBJECT")
data.vrm_addon_extension.spec_version = "1.0"
vrm = data.vrm_addon_extension.vrm1
for name in joints:
    getattr(vrm.humanoid.human_bones, name).node.bone_name = name
vrm.meta.vrm_name = "Orbit"
vrm.meta.version = "1"
vrm.meta.authors.add().value = "AIVTuber Studio"

materials = {}
for name, rgb in {
    "Shell": (.70, .79, 1), "Ink": (.02, .018, .06), "Visor": (.007, .012, .037),
    "Mint": (.025, .92, .63), "Sun": (1, .44, .06), "Rose": (1, .19, .25), "Iris": (.24, .14, .52)
}.items():
    material = bpy.data.materials.new(name)
    if bpy.app.version < (5, 0, 0):
        material.use_nodes = True
    shader = material.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (*rgb, 1)
    shader.inputs["Roughness"].default_value = .38
    if name in {"Mint", "Rose", "Sun"}:
        shader.inputs["Emission Color"].default_value = (*rgb, 1)
        shader.inputs["Emission Strength"].default_value = .55
    materials[name] = material


def piece(parent, color, position, size):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=16, location=position)
    obj = bpy.context.object
    obj.name = parent + "_" + color
    obj.scale = size
    obj.data.materials.append(materials[color])
    bpy.ops.object.shade_smooth()
    bpy.context.view_layer.update()
    world = obj.matrix_world.copy()
    obj.parent = rig
    obj.parent_type = "BONE"
    obj.parent_bone = parent
    obj.matrix_world = world
    return obj


def expression(obj, name, scale, curve=0):
    if not obj.data.shape_keys:
        obj.shape_key_add(name="Basis")
    key = obj.shape_key_add(name=name)
    for point in key.data:
        point.co.z = point.co.z * scale + curve * point.co.x**2
    bind = getattr(vrm.expressions.preset, name).morph_target_binds.add()
    bind.node.mesh_object_name, bind.index, bind.weight = obj.name, key.name, 1


piece("head", "Shell", (0, 0, 1.27), (.38, .30, .318))
piece("head", "Ink", (0, -.136, 1.27), (.35, .206, .26))
piece("head", "Visor", (0, -.158, 1.27), (.338, .205, .247))
piece("head", "Iris", (0, 0, 1.635), (.014, .014, .11))
piece("head", "Sun", (0, 0, 1.731), (.053, .053, .053))
mouth = piece("head", "Rose", (0, -.359, 1.194), (.06, .015, .01))
expression(mouth, "aa", 4.4)
expression(mouth, "happy", .9, 1.7)
expression(mouth, "sad", .9, -1.7)
piece("spine", "Ink", (0, 0, .94), (.11, .11, .13))
piece("spine", "Mint", (0, 0, .949), (.15, .15, .034))
piece("spine", "Shell", (0, 0, .75), (.243, .176, .224))
piece("spine", "Ink", (0, -.167, .77), (.093, .023, .093))
piece("spine", "Mint", (0, -.18, .77), (.057, .022, .057))
piece("hips", "Iris", (0, 0, .535), (.19, .12, .125))
for side, s in [("left", 1), ("right", -1)]:
    eye = piece("head", "Mint", (.125*s, -.345, 1.288), (.033, .015, .065))
    expression(eye, "blink_" + side, .09)
    piece("head", "Rose", (.194*s, -.309, 1.222), (.038, .012, .016))
    piece("head", "Ink", (.352*s, 0, 1.27), (.087, .15, .171))
    piece("head", "Mint", (.40*s, 0, 1.27), (.052, .136, .142))
    piece("head", "Iris", (.44*s, 0, 1.27), (.039, .108, .117))
    ear = piece("head", "Iris", (.225*s, 0, 1.529), (.067, .076, .147))
    ear.rotation_euler.y = s * math.radians(26)
    piece(side + "_upper_arm", "Iris", (.312*s, 0, .859), (.155, .084, .086))
    piece(side + "_lower_arm", "Shell", (.55*s, 0, .856), (.14, .081, .092))
    piece(side + "_hand", "Sun", (.703*s, 0, .856), (.083, .081, .084))
    piece(side + "_upper_leg", "Ink", (.115*s, 0, .402), (.09, .09, .145))
    piece(side + "_lower_leg", "Shell", (.115*s, 0, .219), (.1, .1, .148))
    piece(side + "_foot", "Iris", (.115*s, -.035, .079), (.106, .14, .082))

addon = runpy.run_path(str(root / "upstream/mcp-for-blender/addon.py"))
info = addon["BlenderMCPServer"]().get_scene_info()
if info.get("object_count") != len(scene.objects) or not info["materials_count"]:
    raise RuntimeError("MCP scene inspection failed")
with TemporaryDirectory(dir=target.parent) as folder:
    output = Path(folder) / target.name
    result = bpy.ops.export_scene.vrm(filepath=str(output), armature_object_name=rig.name)
    if result != {"FINISHED"} or output.read_bytes()[:4] != b"glTF":
        raise RuntimeError(f"VRM export failed: {result}")
    target.hardlink_to(output)
print(f"Orbit: {len(joints)} humanoid bones, {info['object_count']} objects, saved {target.name}")
