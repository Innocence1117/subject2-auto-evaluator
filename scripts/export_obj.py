# -*- coding: utf-8 -*-
"""从三个 .blend 白模导出 Wavefront OBJ（Blender 4.5 后台脚本）。

用法（Git Bash）：
  /d/blender/blender.exe -b -P scripts/export_obj.py

坐标约定（docs/coords.md §2 / §6）：
  - 场地 2D 世界坐标 (x, y)  ->  OBJ (x, 0, -y)
  - 坡道有高度 z（Z-up）     ->  OBJ 的 y = 高度
  - Blender 导出参数 forward_axis='NEGATIVE_Z', up_axis='Y' 正好完成
    (x, y, z)_blender -> (x, z, -y)_obj 的变换；与现存的
    models/场地白模.obj（Forward -Z / Up Y）保持同一约定。
  - 只导出 MESH 对象（地面 + 标线 + 桩杆），不导出相机；无材质 / 无 MTL。

尺寸全部来自 .blend <- outline.json <- track/track.wang.json，本脚本不写死数字。
"""
import bpy
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSET_DIR = os.path.join(ROOT, "white_models")
MODEL_DIR = os.path.join(ROOT, "models")
PROJECTS = ["hill_start", "s_curve", "right_angle"]

os.makedirs(MODEL_DIR, exist_ok=True)
bpy.context.preferences.filepaths.save_version = 0

for key in PROJECTS:
    blend = os.path.join(ASSET_DIR, key + ".blend")
    bpy.ops.wm.open_mainfile(filepath=blend)

    # 只选中 MESH：相机不进 OBJ
    bpy.ops.object.select_all(action="DESELECT")
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]

    obj_path = os.path.join(MODEL_DIR, key + ".obj")
    bpy.ops.wm.obj_export(
        filepath=obj_path,
        forward_axis="NEGATIVE_Z",
        up_axis="Y",
        export_selected_objects=True,
        export_materials=False,
        export_uv=False,
        export_normals=False,
        export_triangulated_mesh=False,
        apply_modifiers=True,
        global_scale=1.0,
    )
    # 复核：OBJ 顶点数 / 对象数
    nv = sum(len(o.data.vertices) for o in meshes)
    print("[OK]", key, "->", os.path.relpath(obj_path, ROOT),
          "| meshes=", len(meshes), "vertices=", nv)
