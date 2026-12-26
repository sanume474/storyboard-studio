"""
Storyboard Studio - Persistent Headless Blender Render & Export Worker
Protocol: JSON Lines over stdin/stdout with '@@SB_JSON@@' prefix on stdout.
Coordinate system:
  - Units: meters
  - X: East (+right on 2D plan), Y: North (+up on 2D plan), Z: Up
  - rot (deg): 0 = facing +Y (North), 90 = facing +X (East), clockwise
"""

import base64
import json
import math
import os
import sys
import tempfile
import time
import traceback

import bpy
from mathutils import Euler

PREFIX = "@@SB_JSON@@"
ROOT_COLLECTION_NAME = "SB_Scene"


def emit(payload: dict) -> None:
    sys.stdout.write(PREFIX + json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def remove_collection_tree(col: bpy.types.Collection) -> None:
    for child in list(col.children):
        remove_collection_tree(child)
    for obj in list(col.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.collections.remove(col)


def reset_scene_collections() -> bpy.types.Collection:
    if ROOT_COLLECTION_NAME in bpy.data.collections:
        remove_collection_tree(bpy.data.collections[ROOT_COLLECTION_NAME])

    # Remove orphan data-blocks to prevent memory growth across renders
    for mesh in list(bpy.data.meshes):
        if mesh.users == 0:
            bpy.data.meshes.remove(mesh)
    for cam in list(bpy.data.cameras):
        if cam.users == 0:
            bpy.data.cameras.remove(cam)
    for light in list(bpy.data.lights):
        if light.users == 0:
            bpy.data.lights.remove(light)

    root = bpy.data.collections.new(ROOT_COLLECTION_NAME)
    bpy.context.scene.collection.children.link(root)
    return root


def get_or_create_material(name: str, rgba: tuple[float, float, float, float]) -> bpy.types.Material:
    mat = bpy.data.materials.get(name)
    if mat is None:
        mat = bpy.data.materials.new(name=name)
        mat.use_nodes = True
        bsdf = mat.node_tree.nodes.get("Principled BSDF")
        if bsdf:
            bsdf.inputs["Base Color"].default_value = rgba
            bsdf.inputs["Roughness"].default_value = 0.88
    mat.diffuse_color = rgba
    return mat


def link_obj(col: bpy.types.Collection, obj: bpy.types.Object) -> None:
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    col.objects.link(obj)


def set_hidden(obj: bpy.types.Object, hidden: bool) -> None:
    obj.hide_viewport = hidden
    obj.hide_render = hidden
    for ch in obj.children:
        set_hidden(ch, hidden)


def make_box(
    col: bpy.types.Collection,
    name: str,
    size: tuple[float, float, float],
    location: tuple[float, float, float],
    rotation_z_deg: float = 0.0,
    mat: bpy.types.Material | None = None,
    color: tuple[float, float, float, float] | None = None,
    parent: bpy.types.Object | None = None,
) -> bpy.types.Object:
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=location)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = (size[0], size[1], size[2])
    obj.rotation_euler = (0.0, 0.0, math.radians(-rotation_z_deg))
    if mat:
        obj.data.materials.append(mat)
    if color:
        obj.color = color
    if parent:
        obj.parent = parent
    link_obj(col, obj)
    return obj


def make_cylinder(
    col: bpy.types.Collection,
    name: str,
    radius: float,
    depth: float,
    location: tuple[float, float, float],
    rotation: tuple[float, float, float] = (0.0, 0.0, 0.0),
    mat: bpy.types.Material | None = None,
    color: tuple[float, float, float, float] | None = None,
    parent: bpy.types.Object | None = None,
    vertices: int = 16,
) -> bpy.types.Object:
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=radius, depth=depth, location=location)
    obj = bpy.context.active_object
    obj.name = name
    obj.rotation_euler = rotation
    if mat:
        obj.data.materials.append(mat)
    if color:
        obj.color = color
    if parent:
        obj.parent = parent
    link_obj(col, obj)
    return obj


def make_sphere(
    col: bpy.types.Collection,
    name: str,
    radius: float,
    location: tuple[float, float, float],
    mat: bpy.types.Material | None = None,
    color: tuple[float, float, float, float] | None = None,
    parent: bpy.types.Object | None = None,
) -> bpy.types.Object:
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, radius=radius, location=location)
    obj = bpy.context.active_object
    obj.name = name
    if mat:
        obj.data.materials.append(mat)
    if color:
        obj.color = color
    if parent:
        obj.parent = parent
    link_obj(col, obj)
    return obj


def build_floor(col: bpy.types.Collection, mat_floor: bpy.types.Material, mat_grid: bpy.types.Material) -> None:
    bpy.ops.mesh.primitive_plane_add(size=80.0, location=(0.0, 0.0, 0.0))
    plane = bpy.context.active_object
    plane.name = "SB_Ground"
    plane.data.materials.append(mat_floor)
    plane.color = (0.94, 0.94, 0.95, 1.0)
    link_obj(col, plane)

    mesh = bpy.data.meshes.new("SB_GridMesh")
    verts = []
    faces = []
    half = 12
    w = 0.012
    z = 0.003
    for i in range(-half, half + 1):
        idx = len(verts)
        verts.extend([(i - w, -half, z), (i + w, -half, z), (i + w, half, z), (i - w, half, z)])
        faces.append((idx, idx + 1, idx + 2, idx + 3))
        idx = len(verts)
        verts.extend([(-half, i - w, z), (half, i - w, z), (half, i + w, z), (-half, i + w, z)])
        faces.append((idx, idx + 1, idx + 2, idx + 3))
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    grid_obj = bpy.data.objects.new("SB_Grid", mesh)
    grid_obj.data.materials.append(mat_grid)
    grid_obj.color = (0.76, 0.78, 0.80, 1.0)
    link_obj(col, grid_obj)


def build_wall(col: bpy.types.Collection, item: dict, mat_wall: bpy.types.Material, hidden: bool) -> None:
    x1 = float(item.get("x1", 0.0))
    y1 = float(item.get("y1", 0.0))
    x2 = float(item.get("x2", 3.0))
    y2 = float(item.get("y2", 0.0))
    height = max(0.2, float(item.get("height", 2.8)))
    thickness = max(0.05, float(item.get("thickness", 0.16)))

    dx = x2 - x1
    dy = y2 - y1
    length = math.hypot(dx, dy)
    if length < 0.05:
        return

    cx = (x1 + x2) * 0.5
    cy = (y1 + y2) * 0.5
    angle_rad = math.atan2(dy, dx)

    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(cx, cy, height * 0.5))
    wall = bpy.context.active_object
    wall.name = item.get("name") or f"Wall_{item.get('id', 'w')}"
    wall.scale = (length, thickness, height)
    wall.rotation_euler = (0.0, 0.0, angle_rad)
    wall.data.materials.append(mat_wall)
    wall.color = (0.86, 0.86, 0.88, 1.0)
    link_obj(col, wall)
    if hidden:
        set_hidden(wall, True)


def build_actor(
    col: bpy.types.Collection,
    item: dict,
    mat_actor: bpy.types.Material,
    mat_accent: bpy.types.Material,
    hidden: bool,
) -> None:
    x = float(item.get("x", 0.0))
    y = float(item.get("y", 0.0))
    z = float(item.get("z", 0.0))
    rot = float(item.get("rot", 0.0))
    height = max(0.5, float(item.get("height", 1.7)))
    pose = item.get("pose", "stand")
    s = height / 1.7

    root = bpy.data.objects.new(item.get("name") or f"Actor_{item.get('id', 'a')}", None)
    root.location = (x, y, z)
    root.rotation_euler = (0.0, 0.0, math.radians(-rot))
    link_obj(col, root)

    c_body = (0.88, 0.90, 0.94, 1.0)
    c_accent = (0.35, 0.42, 0.52, 1.0)

    if pose == "sit":
        hip_z = 0.48 * s
        for side in (-1, 1):
            make_cylinder(
                col, "Thigh", 0.075 * s, 0.42 * s,
                (side * 0.11 * s, 0.18 * s, hip_z),
                rotation=(math.radians(90), 0.0, 0.0),
                mat=mat_actor, color=c_body, parent=root,
            )
            make_cylinder(
                col, "Shin", 0.062 * s, 0.44 * s,
                (side * 0.11 * s, 0.37 * s, 0.24 * s),
                mat=mat_actor, color=c_body, parent=root,
            )
        torso_z = hip_z + 0.30 * s
        shoulder_z = hip_z + 0.54 * s
        head_z = hip_z + 0.72 * s
    else:
        for side in (-1, 1):
            make_cylinder(
                col, "Leg", 0.072 * s, 0.84 * s,
                (side * 0.11 * s, 0.0, 0.42 * s),
                mat=mat_actor, color=c_body, parent=root,
            )
        torso_z = 1.12 * s
        shoulder_z = 1.38 * s
        head_z = 1.56 * s

    make_box(col, "Torso", (0.36 * s, 0.21 * s, 0.52 * s), (0.0, 0.0, torso_z), mat=mat_actor, color=c_body, parent=root)
    make_cylinder(
        col, "Shoulders", 0.065 * s, 0.44 * s,
        (0.0, 0.0, shoulder_z),
        rotation=(0.0, math.radians(90), 0.0),
        mat=mat_actor, color=c_body, parent=root,
    )
    for side in (-1, 1):
        make_cylinder(
            col, "Arm", 0.052 * s, 0.56 * s,
            (side * 0.24 * s, 0.02 * s, shoulder_z - 0.26 * s),
            mat=mat_actor, color=c_body, parent=root,
        )
    make_sphere(col, "Head", 0.115 * s, (0.0, 0.0, head_z), mat=mat_actor, color=c_body, parent=root)
    make_box(
        col, "FaceIndicator", (0.14 * s, 0.05 * s, 0.045 * s),
        (0.0, 0.105 * s, head_z + 0.015 * s),
        mat=mat_accent, color=c_accent, parent=root,
    )
    if hidden:
        set_hidden(root, True)


def build_prop(col: bpy.types.Collection, item: dict, mat_prop: bpy.types.Material, hidden: bool) -> None:
    x = float(item.get("x", 0.0))
    y = float(item.get("y", 0.0))
    z = float(item.get("z", 0.0))
    rot = float(item.get("rot", 0.0))
    w = max(0.15, float(item.get("width", 1.2)))
    d = max(0.15, float(item.get("depth", 0.8)))
    h = max(0.15, float(item.get("height", 0.75)))
    kind = item.get("kind", "table")

    root = bpy.data.objects.new(item.get("name") or f"Prop_{item.get('id', 'p')}", None)
    root.location = (x, y, z)
    root.rotation_euler = (0.0, 0.0, math.radians(-rot))
    link_obj(col, root)

    c_prop = (0.82, 0.80, 0.77, 1.0)

    if kind == "table":
        top_t = 0.06
        make_box(col, "TableTop", (w, d, top_t), (0.0, 0.0, h - top_t * 0.5), mat=mat_prop, color=c_prop, parent=root)
        leg_h = max(0.1, h - top_t)
        lx = max(0.05, w * 0.5 - 0.06)
        ly = max(0.05, d * 0.5 - 0.06)
        for sx in (-1, 1):
            for sy in (-1, 1):
                make_box(col, "Leg", (0.05, 0.05, leg_h), (sx * lx, sy * ly, leg_h * 0.5), mat=mat_prop, color=c_prop, parent=root)
    elif kind == "chair":
        seat_h = min(0.46, h * 0.55)
        make_box(col, "Seat", (w, d, 0.05), (0.0, 0.0, seat_h), mat=mat_prop, color=c_prop, parent=root)
        back_h = max(0.2, h - seat_h)
        make_box(col, "Back", (w, 0.05, back_h), (0.0, -d * 0.5 + 0.025, seat_h + back_h * 0.5), mat=mat_prop, color=c_prop, parent=root)
        lx = max(0.04, w * 0.5 - 0.04)
        ly = max(0.04, d * 0.5 - 0.04)
        for sx in (-1, 1):
            for sy in (-1, 1):
                make_box(col, "Leg", (0.04, 0.04, seat_h), (sx * lx, sy * ly, seat_h * 0.5), mat=mat_prop, color=c_prop, parent=root)
    elif kind == "sofa":
        seat_h = min(0.42, h * 0.52)
        make_box(col, "Base", (w, d, seat_h), (0.0, 0.0, seat_h * 0.5), mat=mat_prop, color=c_prop, parent=root)
        back_h = max(0.25, h - seat_h)
        make_box(col, "Back", (w, 0.18, back_h), (0.0, -d * 0.5 + 0.09, seat_h + back_h * 0.5), mat=mat_prop, color=c_prop, parent=root)
        arm_h = back_h * 0.55
        for sx in (-1, 1):
            make_box(col, "Arm", (0.14, d, arm_h), (sx * (w * 0.5 - 0.07), 0.0, seat_h + arm_h * 0.5), mat=mat_prop, color=c_prop, parent=root)
    elif kind == "bed":
        make_box(col, "Mattress", (w, d, h), (0.0, 0.0, h * 0.5), mat=mat_prop, color=c_prop, parent=root)
        make_box(col, "Headboard", (w, 0.08, h + 0.45), (0.0, -d * 0.5 + 0.04, (h + 0.45) * 0.5), mat=mat_prop, color=c_prop, parent=root)
        make_box(col, "Pillow", (w * 0.65, 0.35, 0.14), (0.0, -d * 0.5 + 0.32, h + 0.07), mat=mat_prop, color=(0.95, 0.95, 0.96, 1.0), parent=root)
    else:
        make_box(col, "Box", (w, d, h), (0.0, 0.0, h * 0.5), mat=mat_prop, color=c_prop, parent=root)

    if hidden:
        set_hidden(root, True)


def build_camera(col: bpy.types.Collection, item: dict, is_active: bool) -> bpy.types.Object:
    cam_data = bpy.data.cameras.new(name=item.get("name") or f"CamData_{item.get('id', 'c')}")
    cam_data.lens = max(8.0, min(300.0, float(item.get("focal", 35.0))))
    cam_data.sensor_width = max(10.0, min(70.0, float(item.get("sensorWidth", 36.0))))
    cam_data.clip_start = 0.05
    cam_data.clip_end = 250.0

    cam_obj = bpy.data.objects.new(item.get("name") or f"Cam_{item.get('id', 'c')}", cam_data)
    x = float(item.get("x", 0.0))
    y = float(item.get("y", -4.0))
    z = float(item.get("height", 1.5))
    yaw = float(item.get("rot", 0.0))
    tilt = float(item.get("tilt", 0.0))
    roll = float(item.get("roll", 0.0))

    cam_obj.location = (x, y, z)
    cam_obj.rotation_euler = Euler(
        (math.radians(90.0 + tilt), math.radians(roll), math.radians(-yaw)),
        "XYZ",
    )
    link_obj(col, cam_obj)

    if is_active:
        bpy.context.scene.camera = cam_obj
    return cam_obj


def configure_render(style: str, width: int, height: int, root_col: bpy.types.Collection) -> None:
    scene = bpy.context.scene
    scene.render.resolution_x = max(160, min(2560, int(width)))
    scene.render.resolution_y = max(90, min(1440, int(height)))
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"

    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0.0

    if scene.world is None:
        scene.world = bpy.data.worlds.new("SB_World")

    if style == "freestyle":
        scene.world.use_nodes = True
        nt = scene.world.node_tree
        nt.nodes.clear()
        n_lp = nt.nodes.new("ShaderNodeLightPath")
        n_bg_cam = nt.nodes.new("ShaderNodeBackground")
        n_bg_cam.inputs["Color"].default_value = (0.97, 0.97, 0.98, 1.0)
        n_bg_cam.inputs["Strength"].default_value = 1.0
        n_bg_amb = nt.nodes.new("ShaderNodeBackground")
        n_bg_amb.inputs["Color"].default_value = (0.72, 0.74, 0.78, 1.0)
        n_bg_amb.inputs["Strength"].default_value = 0.45
        n_mix = nt.nodes.new("ShaderNodeMixShader")
        n_out = nt.nodes.new("ShaderNodeOutputWorld")
        nt.links.new(n_lp.outputs["Is Camera Ray"], n_mix.inputs["Fac"])
        nt.links.new(n_bg_amb.outputs["Background"], n_mix.inputs[1])
        nt.links.new(n_bg_cam.outputs["Background"], n_mix.inputs[2])
        nt.links.new(n_mix.outputs["Shader"], n_out.inputs["Surface"])

        engines = {e.identifier for e in scene.render.bl_rna.properties["engine"].enum_items}
        if "BLENDER_EEVEE_NEXT" in engines:
            scene.render.engine = "BLENDER_EEVEE_NEXT"
        elif "BLENDER_EEVEE" in engines:
            scene.render.engine = "BLENDER_EEVEE"
        else:
            scene.render.engine = "BLENDER_WORKBENCH"

        if hasattr(scene, "eevee") and hasattr(scene.eevee, "taa_render_samples"):
            scene.eevee.taa_render_samples = 16

        scene.render.use_freestyle = True
        scene.render.line_thickness_mode = "ABSOLUTE"
        scene.render.line_thickness = 1.8

        vl = scene.view_layers[0]
        vl.use_freestyle = True
        fs = vl.freestyle_settings
        fs.crease_angle = math.radians(134.0)
        if not fs.linesets:
            ls = fs.linesets.new("StoryboardLines")
        else:
            ls = fs.linesets[0]
        if ls.linestyle is None:
            ls.linestyle = bpy.data.linestyles.get("SB_LineStyle") or bpy.data.linestyles.new("SB_LineStyle")
        ls.select_by_visibility = True
        ls.visibility = "VISIBLE"
        ls.select_by_edge_types = True
        ls.select_silhouette = True
        ls.select_border = True
        ls.select_crease = True
        ls.select_contour = True
        ls.select_external_contour = True
        ls.select_material_boundary = True
        ls.linestyle.color = (0.05, 0.06, 0.08)
        ls.linestyle.thickness = 1.8
        ls.linestyle.alpha = 1.0

        light_data = bpy.data.lights.new(name="SB_Sun", type="SUN")
        light_data.energy = 1.15
        light_obj = bpy.data.objects.new(name="SB_Sun", object_data=light_data)
        light_obj.rotation_euler = (math.radians(48), math.radians(15), math.radians(32))
        link_obj(root_col, light_obj)
    else:
        scene.world.use_nodes = False
        scene.world.color = (0.97, 0.97, 0.98)

        scene.render.engine = "BLENDER_WORKBENCH"
        scene.render.use_freestyle = False
        shading = scene.display.shading
        shading.light = "STUDIO"
        shading.color_type = "OBJECT"
        shading.show_specular_highlight = False
        shading.show_object_outline = True
        shading.object_outline_color = (0.06, 0.07, 0.09)
        shading.show_cavity = True
        shading.cavity_type = "BOTH"
        shading.cavity_ridge_factor = 1.3
        shading.cavity_valley_factor = 1.5
        shading.show_shadows = True
        scene.display.shadow_shift = 0.12
        scene.display.shadow_focus = 0.45
        scene.display.render_aa = "8"


def populate_scene(scene_data: dict, active_cam_id: str | None, style: str, width: int, height: int) -> None:
    root_col = reset_scene_collections()

    # Build Blender sub-collections matching Outliner hierarchy
    col_map: dict[str, bpy.types.Collection] = {}
    col_visible: dict[str, bool] = {}

    raw_cols = scene_data.get("collections") or []
    for cinfo in raw_cols:
        cid = cinfo.get("id")
        if not cid:
            continue
        cname = cinfo.get("name") or cid
        bcol = bpy.data.collections.new(cname)
        root_col.children.link(bcol)
        vis = cinfo.get("visible", True) is not False
        bcol.hide_viewport = not vis
        bcol.hide_render = not vis
        col_map[cid] = bcol
        col_visible[cid] = vis

    def get_col(item: dict, fallback_id: str, fallback_name: str) -> tuple[bpy.types.Collection, bool]:
        cid = item.get("collectionId") or fallback_id
        if cid not in col_map:
            bcol = bpy.data.collections.new(fallback_name)
            root_col.children.link(bcol)
            col_map[cid] = bcol
            col_visible[cid] = True
        item_vis = item.get("visible", True) is not False
        return col_map[cid], (not item_vis) or (not col_visible.get(cid, True))

    mat_floor = get_or_create_material("SB_MatFloor", (0.95, 0.95, 0.96, 1.0))
    mat_grid = get_or_create_material("SB_MatGrid", (0.78, 0.80, 0.82, 1.0))
    mat_wall = get_or_create_material("SB_MatWall", (0.87, 0.87, 0.89, 1.0))
    mat_actor = get_or_create_material("SB_MatActor", (0.90, 0.92, 0.95, 1.0))
    mat_accent = get_or_create_material("SB_MatAccent", (0.30, 0.36, 0.45, 1.0))
    mat_prop = get_or_create_material("SB_MatProp", (0.83, 0.81, 0.78, 1.0))

    build_floor(root_col, mat_floor, mat_grid)

    for wall in scene_data.get("walls", []):
        col, hidden = get_col(wall, "col_arch", "Architecture")
        build_wall(col, wall, mat_wall, hidden)

    for prop in scene_data.get("props", []):
        col, hidden = get_col(prop, "col_props", "Props")
        build_prop(col, prop, mat_prop, hidden)

    for actor in scene_data.get("actors", []):
        col, hidden = get_col(actor, "col_actors", "Actors")
        build_actor(col, actor, mat_actor, mat_accent, hidden)

    cameras = scene_data.get("cameras", [])
    active_cam_obj = None
    for idx, cam in enumerate(cameras):
        col, _ = get_col(cam, "col_cameras", "Cameras")
        is_active = (cam.get("id") == active_cam_id) or (active_cam_id is None and idx == 0)
        obj = build_camera(col, cam, is_active)
        if is_active:
            active_cam_obj = obj

    if active_cam_obj is None:
        if cameras:
            col, _ = get_col(cameras[0], "col_cameras", "Cameras")
            build_camera(col, cameras[0], True)
        else:
            build_camera(
                root_col,
                {"id": "fallback", "x": 0.0, "y": -6.0, "height": 2.2, "rot": 0.0, "tilt": -12.0, "focal": 35.0},
                True,
            )

    configure_render(style, width, height, root_col)


def handle_render(req: dict, out_path: str) -> dict:
    t0 = time.perf_counter()
    populate_scene(
        req.get("scene", {}),
        req.get("cameraId"),
        req.get("style", "workbench"),
        int(req.get("width", 768)),
        int(req.get("height", 432)),
    )

    bpy.context.scene.render.filepath = out_path
    bpy.ops.render.render(write_still=True)

    with open(out_path, "rb") as f:
        b64 = base64.b64encode(f.read()).decode("ascii")

    elapsed_ms = int((time.perf_counter() - t0) * 1000)
    return {
        "id": req.get("id"),
        "ok": True,
        "imageBase64": b64,
        "width": bpy.context.scene.render.resolution_x,
        "height": bpy.context.scene.render.resolution_y,
        "elapsedMs": elapsed_ms,
    }


def handle_export_blend(req: dict) -> dict:
    filepath = req.get("filepath")
    if not filepath:
        return {"id": req.get("id"), "ok": False, "error": "Missing filepath for .blend export"}

    os.makedirs(os.path.dirname(os.path.abspath(filepath)), exist_ok=True)
    populate_scene(
        req.get("scene", {}),
        req.get("cameraId"),
        req.get("style", "workbench"),
        int(req.get("width", 1920)),
        int(req.get("height", 1080)),
    )
    bpy.ops.wm.save_as_mainfile(filepath=filepath)
    return {"id": req.get("id"), "ok": True, "filepath": filepath}


def keyframe_visibility_recursive(obj: bpy.types.Object, hidden: bool, frame: int) -> None:
    obj.hide_viewport = hidden
    obj.hide_render = hidden
    obj.keyframe_insert(data_path="hide_viewport", frame=frame)
    obj.keyframe_insert(data_path="hide_render", frame=frame)
    for ch in obj.children:
        keyframe_visibility_recursive(ch, hidden, frame)


def set_all_keyframes_constant() -> None:
    for action in bpy.data.actions:
        for fcurve in action.fcurves:
            for kp in fcurve.keyframe_points:
                kp.interpolation = "CONSTANT"


def handle_export_scene_blend(req: dict) -> dict:
    """
    Export an entire Scene (1 set = 1 .blend) with every Cut placed 30 frames apart (1, 31, 61, ...).
    Inserts keyframes for all objects at every cut frame and binds camera timeline markers.
    """
    filepath = req.get("filepath")
    if not filepath:
        return {"id": req.get("id"), "ok": False, "error": "Missing filepath for .blend export"}

    cuts = req.get("cuts") or []
    if not cuts:
        return handle_export_blend(req)

    os.makedirs(os.path.dirname(os.path.abspath(filepath)), exist_ok=True)

    root_col = reset_scene_collections()
    scene = bpy.context.scene

    # Clear existing timeline markers and actions
    for m in list(scene.timeline_markers):
        scene.timeline_markers.remove(m)
    for act in list(bpy.data.actions):
        if act.users == 0:
            bpy.data.actions.remove(act)

    mat_floor = get_or_create_material("SB_MatFloor", (0.95, 0.95, 0.96, 1.0))
    mat_grid = get_or_create_material("SB_MatGrid", (0.78, 0.80, 0.82, 1.0))
    mat_wall = get_or_create_material("SB_MatWall", (0.87, 0.87, 0.89, 1.0))
    mat_actor = get_or_create_material("SB_MatActor", (0.90, 0.92, 0.95, 1.0))
    mat_accent = get_or_create_material("SB_MatAccent", (0.30, 0.36, 0.45, 1.0))
    mat_prop = get_or_create_material("SB_MatProp", (0.83, 0.81, 0.78, 1.0))

    build_floor(root_col, mat_floor, mat_grid)

    # 1) Union all collections and objects across all cuts
    col_map: dict[str, bpy.types.Collection] = {}
    for cut in cuts:
        sdata = cut.get("scene", {})
        for cinfo in sdata.get("collections") or []:
            cid = cinfo.get("id")
            if cid and cid not in col_map:
                bcol = bpy.data.collections.new(cinfo.get("name") or cid)
                root_col.children.link(bcol)
                col_map[cid] = bcol

    def get_col(item: dict, fallback_id: str, fallback_name: str) -> bpy.types.Collection:
        cid = item.get("collectionId") or fallback_id
        if cid not in col_map:
            bcol = bpy.data.collections.new(fallback_name)
            root_col.children.link(bcol)
            col_map[cid] = bcol
        return col_map[cid]

    cam_objs: dict[str, bpy.types.Object] = {}
    actor_objs: dict[str, bpy.types.Object] = {}
    wall_objs: dict[str, bpy.types.Object] = {}
    prop_objs: dict[str, bpy.types.Object] = {}

    # Track initial prop dimensions so per-cut scale keyframes remain exact
    prop_base_dims: dict[str, tuple[float, float, float]] = {}

    for cut in cuts:
        sdata = cut.get("scene", {})
        for cam in sdata.get("cameras", []):
            oid = cam.get("id")
            if oid and oid not in cam_objs:
                cam_objs[oid] = build_camera(get_col(cam, "col_cameras", "Cameras"), cam, False)

        for actor in sdata.get("actors", []):
            oid = actor.get("id")
            if oid and oid not in actor_objs:
                col = get_col(actor, "col_actors", "Actors")
                before = set(col.objects)
                build_actor(col, actor, mat_actor, mat_accent, False)
                created = [o for o in col.objects if o not in before and o.parent is None]
                if created:
                    actor_objs[oid] = created[0]

        for wall in sdata.get("walls", []):
            oid = wall.get("id")
            if oid and oid not in wall_objs:
                col = get_col(wall, "col_arch", "Architecture")
                before = set(col.objects)
                build_wall(col, wall, mat_wall, False)
                created = [o for o in col.objects if o not in before]
                if created:
                    wall_objs[oid] = created[0]

        for prop in sdata.get("props", []):
            oid = prop.get("id")
            if oid and oid not in prop_objs:
                col = get_col(prop, "col_props", "Props")
                before = set(col.objects)
                build_prop(col, prop, mat_prop, False)
                created = [o for o in col.objects if o not in before and o.parent is None]
                if created:
                    prop_objs[oid] = created[0]
                    prop_base_dims[oid] = (
                        max(0.15, float(prop.get("width", 1.2))),
                        max(0.15, float(prop.get("depth", 0.8))),
                        max(0.15, float(prop.get("height", 0.75))),
                    )

    # 2) Keyframe every object at 30-frame intervals (1, 31, 61, ...)
    for idx, cut in enumerate(cuts):
        frame = int(cut.get("frame") or (1 + idx * 30))
        scene.frame_set(frame)
        sdata = cut.get("scene", {})

        col_vis: dict[str, bool] = {}
        for cinfo in sdata.get("collections") or []:
            if cinfo.get("id"):
                col_vis[cinfo["id"]] = cinfo.get("visible", True) is not False

        def is_hidden(item: dict) -> bool:
            if item.get("visible", True) is False:
                return True
            cid = item.get("collectionId")
            return bool(cid and not col_vis.get(cid, True))

        # Cameras
        cut_cams = {c.get("id"): c for c in sdata.get("cameras", []) if c.get("id")}
        for oid, obj in cam_objs.items():
            c = cut_cams.get(oid)
            if c is not None:
                obj.location = (float(c.get("x", 0.0)), float(c.get("y", -4.0)), float(c.get("height", 1.5)))
                obj.rotation_euler = Euler(
                    (
                        math.radians(90.0 + float(c.get("tilt", 0.0))),
                        math.radians(float(c.get("roll", 0.0))),
                        math.radians(-float(c.get("rot", 0.0))),
                    ),
                    "XYZ",
                )
                obj.data.lens = max(8.0, min(300.0, float(c.get("focal", 35.0))))
                obj.data.sensor_width = max(10.0, min(70.0, float(c.get("sensorWidth", 36.0))))
                obj.keyframe_insert(data_path="location", frame=frame)
                obj.keyframe_insert(data_path="rotation_euler", frame=frame)
                obj.data.keyframe_insert(data_path="lens", frame=frame)
                keyframe_visibility_recursive(obj, is_hidden(c), frame)
            else:
                obj.keyframe_insert(data_path="location", frame=frame)
                obj.keyframe_insert(data_path="rotation_euler", frame=frame)
                keyframe_visibility_recursive(obj, True, frame)

        # Bind active camera via timeline marker
        active_cam_id = cut.get("cameraId")
        active_cam_obj = cam_objs.get(active_cam_id) if active_cam_id else None
        if active_cam_obj is None and cam_objs:
            active_cam_obj = next(iter(cam_objs.values()))
        if active_cam_obj is not None:
            if idx == 0:
                scene.camera = active_cam_obj
            cut_label = str(cut.get("cutNumber") or f"C{idx + 1:02d}")
            marker = scene.timeline_markers.new(cut_label, frame=frame)
            marker.camera = active_cam_obj

        # Actors
        cut_actors = {a.get("id"): a for a in sdata.get("actors", []) if a.get("id")}
        for oid, obj in actor_objs.items():
            a = cut_actors.get(oid)
            if a is not None:
                obj.location = (float(a.get("x", 0.0)), float(a.get("y", 0.0)), float(a.get("z", 0.0)))
                obj.rotation_euler = (0.0, 0.0, math.radians(-float(a.get("rot", 0.0))))
                obj.keyframe_insert(data_path="location", frame=frame)
                obj.keyframe_insert(data_path="rotation_euler", frame=frame)
                keyframe_visibility_recursive(obj, is_hidden(a), frame)
            else:
                obj.keyframe_insert(data_path="location", frame=frame)
                obj.keyframe_insert(data_path="rotation_euler", frame=frame)
                keyframe_visibility_recursive(obj, True, frame)

        # Walls
        cut_walls = {w.get("id"): w for w in sdata.get("walls", []) if w.get("id")}
        for oid, obj in wall_objs.items():
            w = cut_walls.get(oid)
            if w is not None:
                x1, y1 = float(w.get("x1", 0.0)), float(w.get("y1", 0.0))
                x2, y2 = float(w.get("x2", 3.0)), float(w.get("y2", 0.0))
                h = max(0.2, float(w.get("height", 2.8)))
                t = max(0.05, float(w.get("thickness", 0.16)))
                length = max(0.05, math.hypot(x2 - x1, y2 - y1))
                obj.location = ((x1 + x2) * 0.5, (y1 + y2) * 0.5, h * 0.5)
                obj.scale = (length, t, h)
                obj.rotation_euler = (0.0, 0.0, math.atan2(y2 - y1, x2 - x1))
                obj.keyframe_insert(data_path="location", frame=frame)
                obj.keyframe_insert(data_path="rotation_euler", frame=frame)
                obj.keyframe_insert(data_path="scale", frame=frame)
                keyframe_visibility_recursive(obj, is_hidden(w), frame)
            else:
                obj.keyframe_insert(data_path="location", frame=frame)
                obj.keyframe_insert(data_path="rotation_euler", frame=frame)
                obj.keyframe_insert(data_path="scale", frame=frame)
                keyframe_visibility_recursive(obj, True, frame)

        # Props
        cut_props = {p.get("id"): p for p in sdata.get("props", []) if p.get("id")}
        for oid, obj in prop_objs.items():
            p = cut_props.get(oid)
            if p is not None:
                obj.location = (float(p.get("x", 0.0)), float(p.get("y", 0.0)), float(p.get("z", 0.0)))
                obj.rotation_euler = (0.0, 0.0, math.radians(-float(p.get("rot", 0.0))))
                bw, bd, bh = prop_base_dims.get(oid, (1.0, 1.0, 1.0))
                obj.scale = (
                    max(0.15, float(p.get("width", bw))) / bw,
                    max(0.15, float(p.get("depth", bd))) / bd,
                    max(0.15, float(p.get("height", bh))) / bh,
                )
                obj.keyframe_insert(data_path="location", frame=frame)
                obj.keyframe_insert(data_path="rotation_euler", frame=frame)
                obj.keyframe_insert(data_path="scale", frame=frame)
                keyframe_visibility_recursive(obj, is_hidden(p), frame)
            else:
                obj.keyframe_insert(data_path="location", frame=frame)
                obj.keyframe_insert(data_path="rotation_euler", frame=frame)
                obj.keyframe_insert(data_path="scale", frame=frame)
                keyframe_visibility_recursive(obj, True, frame)

    set_all_keyframes_constant()

    last_frame = int(cuts[-1].get("frame") or (1 + (len(cuts) - 1) * 30))
    scene.frame_start = 1
    scene.frame_end = max(1, last_frame)
    scene.frame_set(1)

    configure_render(
        req.get("style", "workbench"),
        int(req.get("width", 1280)),
        int(req.get("height", 720)),
        root_col,
    )

    bpy.ops.wm.save_as_mainfile(filepath=filepath)
    return {
        "id": req.get("id"),
        "ok": True,
        "filepath": filepath,
        "cutCount": len(cuts),
        "frameEnd": scene.frame_end,
    }


def main() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)

    tmp_dir = tempfile.mkdtemp(prefix="storyboard_studio_")
    out_path = os.path.join(tmp_dir, "frame.png")

    emit({
        "type": "ready",
        "blenderVersion": ".".join(str(x) for x in bpy.app.version),
    })

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        req_id = None
        try:
            req = json.loads(line)
            req_id = req.get("id")
            cmd = req.get("cmd")
            if cmd == "ping":
                emit({"id": req_id, "ok": True, "pong": True})
            elif cmd == "quit":
                emit({"id": req_id, "ok": True})
                break
            elif cmd == "render":
                emit(handle_render(req, out_path))
            elif cmd == "export_blend":
                emit(handle_export_blend(req))
            elif cmd == "export_scene_blend":
                emit(handle_export_scene_blend(req))
            else:
                emit({"id": req_id, "ok": False, "error": f"Unknown command: {cmd}"})
        except Exception as exc:
            emit({
                "id": req_id,
                "ok": False,
                "error": str(exc),
                "trace": traceback.format_exc(),
            })


if __name__ == "__main__":
    main()
