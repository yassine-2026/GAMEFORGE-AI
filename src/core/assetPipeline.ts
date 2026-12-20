import { AIModelManager, matchOllamaModel } from './aiModelManager';
import type { AICallRecord, GameSpecification, GeneratedProjectFile } from './types';

export class AssetPipeline {
  generateAssetScripts(spec: GameSpecification): {
    files: GeneratedProjectFile[];
    limitations: string[];
  } {
    const files: GeneratedProjectFile[] = [];
    const limitations: string[] = [];

    const hasVehicles = spec.requiredSubsystems.includes('Vehicle');
    const isRacing = spec.requiredSubsystems.includes('RaceSystem');
    const isUrban = spec.environments.some((e) => e.biome.includes('Urban'));

    // 1. Real Blender bpy procedural urban/environment asset generator + UV + UCX collision + FBX export
    files.push({
      relativePath: 'Assets/BlenderScripts/generate_environment_props.py',
      category: 'blender_py',
      system: 'Core',
      content: `"""
GAMEFORGE AI - Blender Headless Asset Generator (Modular Environment Architecture)
Run with: blender --background --python generate_environment_props.py -- --out <export_dir>
Creates modular building with base plinth, facade cornices, roof parapet, PBR materials, UV map, and UCX collision box.
"""
import json
import os
import sys
import bpy

def clear_scene():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)

def create_pbr_material(name: str, base_color: tuple, roughness: float, metallic: float = 0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)
        bsdf.inputs["Roughness"].default_value = roughness
        if "Metallic" in bsdf.inputs:
            bsdf.inputs["Metallic"].default_value = metallic
    return mat

def ensure_box_uv(obj):
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=1.15192)
    bpy.ops.object.mode_set(mode='OBJECT')

def build_modular_building(export_dir: str):
    clear_scene()
    mesh_name = "${isUrban ? 'SM_CityTowerBase' : 'SM_ForgeStructure'}"
    concrete = create_pbr_material("M_ForgeConcrete", (0.28, 0.30, 0.34), 0.78, 0.0)
    glass = create_pbr_material("M_ForgeGlass", (0.10, 0.22, 0.34), 0.12, 0.25)
    trim = create_pbr_material("M_ForgeMetalTrim", (0.18, 0.20, 0.24), 0.38, 0.85)

    parts = []
    # Main tower core (in meters; UE imports at 100x cm scale via FBX_SCALE_UNITS)
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 0.0, 6.0))
    core = bpy.context.active_object
    core.scale = (8.0, 8.0, 12.0)
    core.data.materials.append(concrete)
    parts.append(core)

    # Ground podium plinth
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 0.0, 1.1))
    plinth = bpy.context.active_object
    plinth.scale = (9.0, 9.0, 2.2)
    plinth.data.materials.append(trim)
    parts.append(plinth)

    # Glazed window bands across 3 stories
    for floor_z in (4.0, 7.0, 10.0):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 0.0, floor_z))
        band = bpy.context.active_object
        band.scale = (8.18, 8.18, 1.35)
        band.data.materials.append(glass)
        parts.append(band)

    # Roof parapet rim
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 0.0, 12.35))
    parapet = bpy.context.active_object
    parapet.scale = (8.4, 8.4, 0.7)
    parapet.data.materials.append(trim)
    parts.append(parapet)

    bpy.ops.object.select_all(action='DESELECT')
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = core
    bpy.ops.object.join()
    core.name = mesh_name
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    ensure_box_uv(core)

    # UE5 Convex Collision Mesh (UCX_<MeshName>)
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 0.0, 6.2))
    col = bpy.context.active_object
    col.name = f"UCX_{mesh_name}"
    col.scale = (8.6, 8.6, 12.4)
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

    bpy.ops.object.select_all(action='DESELECT')
    core.select_set(True)
    col.select_set(True)
    bpy.context.view_layer.objects.active = core

    os.makedirs(export_dir, exist_ok=True)
    fbx_path = os.path.join(export_dir, f"{mesh_name}.fbx")
    bpy.ops.export_scene.fbx(
        filepath=fbx_path,
        use_selection=True,
        apply_scale_options='FBX_SCALE_UNITS',
        axis_forward='-Z',
        axis_up='Y',
    )
    size_bytes = os.path.getsize(fbx_path) if os.path.exists(fbx_path) else 0
    manifest_path = os.path.join(export_dir, f"{mesh_name}.manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as fh:
        json.dump({
            "asset": mesh_name,
            "fbxPath": fbx_path,
            "sizeBytes": size_bytes,
            "vertices": len(core.data.vertices),
            "faces": len(core.data.polygons),
            "hasCollision": True,
            "hasUV": len(core.data.uv_layers) > 0,
        }, fh, indent=2)
    print(f"Exported Blender FBX: {fbx_path} ({size_bytes} bytes)")

if __name__ == "__main__":
    out_dir = "./Exports"
    if "--out" in sys.argv:
        idx = sys.argv.index("--out")
        if idx + 1 < len(sys.argv):
            out_dir = sys.argv[idx + 1]
    build_modular_building(out_dir)
`,
    });

    if (hasVehicles) {
      files.push({
        relativePath: 'Assets/BlenderScripts/generate_vehicle_chassis.py',
        category: 'blender_py',
        system: 'Vehicle',
        content: `"""
GAMEFORGE AI - Blender Headless Asset Generator (Vehicle Chassis, Cabin & 4 Wheels)
Run with: blender --background --python generate_vehicle_chassis.py -- --out <export_dir>
"""
import json
import math
import os
import sys
import bpy

def clear_scene():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)

def make_mat(name: str, color: tuple, metallic: float, roughness: float):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (*color, 1.0)
        bsdf.inputs["Roughness"].default_value = roughness
        if "Metallic" in bsdf.inputs:
            bsdf.inputs["Metallic"].default_value = metallic
    return mat

def build_sedan(export_dir: str):
    clear_scene()
    paint = make_mat("M_SedanPaint", (0.08, 0.16, 0.34), 0.85, 0.22)
    glass = make_mat("M_SedanGlass", (0.05, 0.08, 0.12), 0.1, 0.08)
    rubber = make_mat("M_WheelRubber", (0.04, 0.04, 0.05), 0.0, 0.88)

    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 0.0, 0.72))
    chassis = bpy.context.active_object
    chassis.name = "SK_ForgeCitySedan"
    chassis.scale = (4.4, 1.9, 0.68)
    chassis.data.materials.append(paint)

    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(-0.2, 0.0, 1.32))
    cabin = bpy.context.active_object
    cabin.scale = (2.15, 1.65, 0.56)
    cabin.data.materials.append(glass)

    wheels = []
    for wx, wy in ((1.35, 0.92), (1.35, -0.92), (-1.35, 0.92), (-1.35, -0.92)):
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=20,
            radius=0.35,
            depth=0.26,
            location=(wx, wy, 0.35),
            rotation=(math.pi / 2.0, 0.0, 0.0),
        )
        wheel = bpy.context.active_object
        wheel.data.materials.append(rubber)
        wheels.append(wheel)

    bpy.ops.object.select_all(action='DESELECT')
    chassis.select_set(True)
    cabin.select_set(True)
    for w in wheels:
        w.select_set(True)
    bpy.context.view_layer.objects.active = chassis
    bpy.ops.object.join()
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=1.15192)
    bpy.ops.object.mode_set(mode='OBJECT')

    os.makedirs(export_dir, exist_ok=True)
    fbx_path = os.path.join(export_dir, "SK_ForgeCitySedan.fbx")
    bpy.ops.export_scene.fbx(
        filepath=fbx_path,
        use_selection=True,
        apply_scale_options='FBX_SCALE_UNITS',
        axis_forward='-Z',
        axis_up='Y',
    )
    size_bytes = os.path.getsize(fbx_path) if os.path.exists(fbx_path) else 0
    with open(os.path.join(export_dir, "SK_ForgeCitySedan.manifest.json"), "w", encoding="utf-8") as fh:
        json.dump({
            "asset": "SK_ForgeCitySedan",
            "fbxPath": fbx_path,
            "sizeBytes": size_bytes,
            "vertices": len(chassis.data.vertices),
            "faces": len(chassis.data.polygons),
            "hasUV": len(chassis.data.uv_layers) > 0,
            "wheels": 4,
        }, fh, indent=2)
    print(f"Exported Vehicle FBX: {fbx_path} ({size_bytes} bytes)")

if __name__ == "__main__":
    out_dir = "./Exports"
    if "--out" in sys.argv:
        idx = sys.argv.index("--out")
        if idx + 1 < len(sys.argv):
            out_dir = sys.argv[idx + 1]
    build_sedan(out_dir)
`,
      });
    }

    if (isRacing) {
      files.push({
        relativePath: 'Assets/BlenderScripts/generate_race_track.py',
        category: 'blender_py',
        system: 'RaceSystem',
        content: `"""
GAMEFORGE AI - Blender Headless Asset Generator (Closed Circuit Race Track, Curbs, Barriers & Start/Finish Arch)
Run with: blender --background --python generate_race_track.py -- --out <export_dir>
Creates a drivable closed race circuit (SM_ForgeRaceTrack.fbx) with PBR asphalt/curb/steel materials,
box UV mapping, and convex collision segments (UCX_SM_ForgeRaceTrack).
"""
import json
import math
import os
import sys
import bpy

def clear_scene():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)

def make_mat(name: str, color: tuple, metallic: float, roughness: float):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (*color, 1.0)
        bsdf.inputs["Roughness"].default_value = roughness
        if "Metallic" in bsdf.inputs:
            bsdf.inputs["Metallic"].default_value = metallic
    return mat

def build_race_track(export_dir: str):
    clear_scene()
    asphalt = make_mat("M_TrackAsphalt", (0.08, 0.08, 0.09), 0.0, 0.72)
    curb_red = make_mat("M_TrackCurbRed", (0.72, 0.07, 0.07), 0.0, 0.55)
    barrier_steel = make_mat("M_TrackBarrier", (0.45, 0.48, 0.52), 0.85, 0.35)
    gantry_banner = make_mat("M_StartFinishGantry", (0.10, 0.14, 0.22), 0.65, 0.28)

    segments = 32
    radius_x = 65.0
    radius_y = 42.0
    road_width = 12.0
    parts = []
    collisions = []

    for idx in range(segments):
        a0 = (idx / float(segments)) * math.tau
        a1 = ((idx + 1) / float(segments)) * math.tau
        am = 0.5 * (a0 + a1)
        x0, y0 = math.cos(a0) * radius_x, math.sin(a0) * radius_y
        x1, y1 = math.cos(a1) * radius_x, math.sin(a1) * radius_y
        cx, cy = 0.5 * (x0 + x1), 0.5 * (y0 + y1)
        dx, dy = x1 - x0, y1 - y0
        seg_len = math.hypot(dx, dy) + 0.6
        yaw = math.atan2(dy, dx)

        # Asphalt deck
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(cx, cy, 0.15), rotation=(0.0, 0.0, yaw))
        road = bpy.context.active_object
        road.scale = (seg_len, road_width, 0.3)
        road.data.materials.append(asphalt)
        parts.append(road)

        # Inner and outer barrier rails
        nx, ny = -math.sin(yaw), math.cos(yaw)
        for side in (-1.0, 1.0):
            bx = cx + nx * (road_width * 0.55) * side
            by = cy + ny * (road_width * 0.55) * side
            bpy.ops.mesh.primitive_cube_add(size=1.0, location=(bx, by, 0.75), rotation=(0.0, 0.0, yaw))
            barrier = bpy.context.active_object
            barrier.scale = (seg_len, 0.45, 1.2)
            barrier.data.materials.append(curb_red if idx % 2 == 0 else barrier_steel)
            parts.append(barrier)

        if idx % 4 == 0:
            bpy.ops.mesh.primitive_cube_add(size=1.0, location=(cx, cy, 0.15), rotation=(0.0, 0.0, yaw))
            col = bpy.context.active_object
            col.name = f"UCX_SM_ForgeRaceTrack_{idx}"
            col.scale = (seg_len, road_width, 0.3)
            bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
            collisions.append(col)

    # Start / Finish overhead gantry arch at angle 0
    gx, gy = radius_x, 0.0
    for py_off in (-road_width * 0.55, road_width * 0.55):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(gx, gy + py_off, 3.2))
        pillar = bpy.context.active_object
        pillar.scale = (0.8, 0.8, 6.4)
        pillar.data.materials.append(barrier_steel)
        parts.append(pillar)

    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(gx, gy, 6.2))
    banner = bpy.context.active_object
    banner.scale = (1.4, road_width * 1.18, 1.1)
    banner.data.materials.append(gantry_banner)
    parts.append(banner)

    bpy.ops.object.select_all(action='DESELECT')
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    track_mesh = bpy.context.active_object
    track_mesh.name = "SM_ForgeRaceTrack"
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=1.15192)
    bpy.ops.object.mode_set(mode='OBJECT')

    bpy.ops.object.select_all(action='DESELECT')
    track_mesh.select_set(True)
    for c in collisions:
        c.select_set(True)
    bpy.context.view_layer.objects.active = track_mesh

    os.makedirs(export_dir, exist_ok=True)
    fbx_path = os.path.join(export_dir, "SM_ForgeRaceTrack.fbx")
    bpy.ops.export_scene.fbx(
        filepath=fbx_path,
        use_selection=True,
        apply_scale_options='FBX_SCALE_UNITS',
        axis_forward='-Z',
        axis_up='Y',
    )
    size_bytes = os.path.getsize(fbx_path) if os.path.exists(fbx_path) else 0
    with open(os.path.join(export_dir, "SM_ForgeRaceTrack.manifest.json"), "w", encoding="utf-8") as fh:
        json.dump({
            "asset": "SM_ForgeRaceTrack",
            "fbxPath": fbx_path,
            "sizeBytes": size_bytes,
            "vertices": len(track_mesh.data.vertices),
            "faces": len(track_mesh.data.polygons),
            "hasCollision": len(collisions) > 0,
            "hasUV": len(track_mesh.data.uv_layers) > 0,
            "checkpoints": 6,
        }, fh, indent=2)
    print(f"Exported Race Track FBX: {fbx_path} ({size_bytes} bytes)")

if __name__ == "__main__":
    out_dir = "./Exports"
    if "--out" in sys.argv:
        idx = sys.argv.index("--out")
        if idx + 1 < len(sys.argv):
            out_dir = sys.argv[idx + 1]
    build_race_track(out_dir)
`,
      });
    }

    const needsNature = spec.assets.some((a) => a.id === 'asset_nature_pack') ||
      spec.environments.some((e) =>
        e.features.some((f) => f.includes('Tree') || f.includes('Rock') || f.includes('Mountain')),
      );

    if (needsNature) {
      files.push({
        relativePath: 'Assets/BlenderScripts/generate_nature_assets.py',
        category: 'blender_py',
        system: 'Core',
        content: `"""
GAMEFORGE AI - Blender Headless Asset Generator (Trees & Rocks)
Run with: blender --background --python generate_nature_assets.py -- --out <export_dir>
"""
import json
import os
import sys
import bpy

def clear_scene():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)

def make_mat(name: str, color: tuple, roughness: float):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (*color, 1.0)
        bsdf.inputs["Roughness"].default_value = roughness
    return mat

def smart_uv(obj):
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=1.15192)
    bpy.ops.object.mode_set(mode='OBJECT')

def build_nature_pack(export_dir: str):
    os.makedirs(export_dir, exist_ok=True)
    # Multi-tier Procedural Pine Tree
    clear_scene()
    bark = make_mat("M_Bark", (0.18, 0.11, 0.06), 0.9)
    leaves = make_mat("M_PineLeaves", (0.07, 0.24, 0.09), 0.85)
    bpy.ops.mesh.primitive_cylinder_add(radius=0.22, depth=3.2, location=(0, 0, 1.6))
    trunk = bpy.context.active_object
    trunk.name = "SM_ForgePineTree"
    trunk.data.materials.append(bark)

    tiers = []
    for radius, depth, z_pos in ((1.7, 2.8, 3.6), (1.3, 2.4, 5.0), (0.85, 2.0, 6.2)):
        bpy.ops.mesh.primitive_cone_add(radius1=radius, radius2=0.05, depth=depth, location=(0, 0, z_pos))
        cone = bpy.context.active_object
        cone.data.materials.append(leaves)
        tiers.append(cone)

    bpy.ops.object.select_all(action='DESELECT')
    trunk.select_set(True)
    for t in tiers:
        t.select_set(True)
    bpy.context.view_layer.objects.active = trunk
    bpy.ops.object.join()
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    smart_uv(trunk)
    tree_fbx = os.path.join(export_dir, "SM_ForgePineTree.fbx")
    bpy.ops.export_scene.fbx(
        filepath=tree_fbx,
        use_selection=True,
        apply_scale_options='FBX_SCALE_UNITS',
    )

    # Procedural Boulder Rock
    clear_scene()
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=1.2, location=(0, 0, 0.8))
    rock = bpy.context.active_object
    rock.name = "SM_ForgeBoulder"
    rock.scale = (1.3, 1.0, 0.75)
    rock.data.materials.append(make_mat("M_Granite", (0.34, 0.35, 0.37), 0.92))
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    smart_uv(rock)
    rock_fbx = os.path.join(export_dir, "SM_ForgeBoulder.fbx")
    bpy.ops.export_scene.fbx(
        filepath=rock_fbx,
        use_selection=True,
        apply_scale_options='FBX_SCALE_UNITS',
    )

    with open(os.path.join(export_dir, "nature_pack.manifest.json"), "w", encoding="utf-8") as fh:
        json.dump({
            "assets": [
                {"name": "SM_ForgePineTree", "fbxPath": tree_fbx, "sizeBytes": os.path.getsize(tree_fbx) if os.path.exists(tree_fbx) else 0},
                {"name": "SM_ForgeBoulder", "fbxPath": rock_fbx, "sizeBytes": os.path.getsize(rock_fbx) if os.path.exists(rock_fbx) else 0},
            ]
        }, fh, indent=2)
    print(f"Exported nature FBX pack to: {export_dir}")

if __name__ == "__main__":
    out_dir = "./Exports"
    if "--out" in sys.argv:
        idx = sys.argv.index("--out")
        if idx + 1 < len(sys.argv):
            out_dir = sys.argv[idx + 1]
    build_nature_pack(out_dir)
`,
      });
    }

    // 2. UE5 Python FBX Importer script with post-import verification & manifest
    files.push({
      relativePath: 'Content/Python/import_blender_assets.py',
      category: 'ue_python',
      system: 'Core',
      content: `"""
GAMEFORGE AI - Unreal Engine 5 Asset Import Pipeline
Imports non-empty exported Blender FBX meshes into /Game/Meshes via unreal.AssetToolsHelpers,
verifies each imported asset exists in the Content Browser, and writes Assets/Exports/import_manifest.json.
"""
import json
import os
import unreal

def import_fbx(fbx_path: str, destination_path: str) -> dict:
    base = os.path.splitext(os.path.basename(fbx_path))[0]
    size_bytes = os.path.getsize(fbx_path) if os.path.exists(fbx_path) else 0
    if size_bytes <= 0:
        unreal.log_error(f"GAMEFORGE AI: Empty or missing FBX asset at {fbx_path}; skipped.")
        return {"file": os.path.basename(fbx_path), "sizeBytes": size_bytes, "imported": False, "assetPath": ""}

    task = unreal.AssetImportTask()
    task.filename = fbx_path
    task.destination_path = destination_path
    task.automated = True
    task.save = True
    task.replace_existing = True
    unreal.AssetToolsHelpers.get_asset_tools().import_asset_tasks([task])

    expected_asset = f"{destination_path}/{base}"
    exists = unreal.EditorAssetLibrary.does_asset_exist(expected_asset)
    if exists:
        unreal.log(f"GAMEFORGE_IMPORT_OK: {expected_asset}")
    else:
        unreal.log_warning(f"GAMEFORGE_IMPORT_MISSING: {expected_asset}")
    return {"file": os.path.basename(fbx_path), "sizeBytes": size_bytes, "imported": bool(exists), "assetPath": expected_asset}

if __name__ == "__main__":
    project_dir = unreal.Paths.project_dir()
    exports_dir = os.path.join(project_dir, "Assets", "Exports")
    results = []
    if os.path.isdir(exports_dir):
        for fname in sorted(os.listdir(exports_dir)):
            if fname.lower().endswith(".fbx"):
                results.append(import_fbx(os.path.join(exports_dir, fname), "/Game/Meshes"))
    else:
        unreal.log_warning(f"GAMEFORGE AI: Exports directory not found at {exports_dir}")

    os.makedirs(exports_dir, exist_ok=True)
    manifest_path = os.path.join(exports_dir, "import_manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as fh:
        json.dump({"importedAssets": results}, fh, indent=2)
    unreal.log(f"GAMEFORGE_IMPORT_MANIFEST: {manifest_path} ({len(results)} FBX files processed)")
`,
    });

    if (spec.audio.sfxEvents.length > 0) {
      limitations.push(
        `Audio assets (${spec.audio.sfxEvents.join(', ')}) require licensed .wav files or user-supplied recordings; no generative audio model is bundled locally.`,
      );
    }
    if (spec.characters.some((c) => c.role === 'player' || c.role === 'law_enforcement')) {
      limitations.push(
        'Skeletal animations and photorealistic rigged character meshes require Blender manual rigging or licensed UE5 Mannequin/MetaHuman assets; procedural modular meshes, race tracks, and vehicles are generated via Blender.',
      );
    }

    return { files, limitations };
  }

  async generateAssetScriptsAsync(
    spec: GameSpecification,
    options?: {
      modelManager?: AIModelManager;
      coderModelTag?: string;
      enforceSequentialSwap?: boolean;
    },
  ): Promise<{
    files: GeneratedProjectFile[];
    limitations: string[];
    aiCall?: AICallRecord;
  }> {
    const base = this.generateAssetScripts(spec);
    if (!options?.modelManager || !options?.coderModelTag) {
      return base;
    }

    const status = await options.modelManager.checkStatus();
    const match = matchOllamaModel(
      status.installedModels,
      options.coderModelTag,
      status.modelDetails,
    );
    if (!status.running || !match.installed) {
      return {
        ...base,
        aiCall: {
          id: `ai_asset_${Date.now()}`,
          role: 'coder',
          modelTag: options.coderModelTag,
          task: 'Generate custom Blender bpy prompt prop script',
          inputPreview: spec.originalPrompt.slice(0, 140),
          outputPreview: '',
          status: 'AI_GENERATION_BLOCKED',
          durationMs: 0,
          error: !status.running ? (status.error ?? 'Ollama offline') : match.reason,
          generatedFilePaths: [],
          timestamp: new Date().toISOString(),
        },
      };
    }

    const resolvedTag = match.matchedTag ?? options.coderModelTag;
    const res = await options.modelManager.generateCompletion(
      resolvedTag,
      'You are a Blender 4.x Python technical artist. Output pure valid Python (no markdown fences) importing bpy, os, sys that creates one environment prop named SM_PromptProp and exports SM_PromptProp.fbx into the --out argument directory. Never call os.system or subprocess.',
      `Create a Blender 4.x procedural prop script tailored for: ${spec.genre} (${spec.originalPrompt.slice(0, 200)}).`,
      { temperature: 0.2, enforceSequentialSwap: options.enforceSequentialSwap ?? true },
    );

    const cleaned = res.text.replace(/^```(?:python)?\s*/i, '').replace(/```\s*$/i, '').trim();
    const isSafePy =
      res.ok &&
      cleaned.includes('import bpy') &&
      cleaned.includes('export_scene.fbx') &&
      !/\b(os\.system|subprocess|eval\(|exec\()\b/.test(cleaned);

    if (isSafePy) {
      const rel = 'Assets/BlenderScripts/generate_prompt_custom_prop.py';
      base.files.push({
        relativePath: rel,
        category: 'blender_py',
        system: 'Core',
        content: `${cleaned}\n`,
      });
      return {
        ...base,
        aiCall: {
          id: `ai_asset_${Date.now()}`,
          role: 'coder',
          modelTag: resolvedTag,
          task: 'Generate custom Blender bpy prompt prop script',
          inputPreview: spec.originalPrompt.slice(0, 140),
          outputPreview: cleaned.slice(0, 240),
          status: 'SUCCESS',
          durationMs: res.durationMs,
          generatedFilePaths: [rel],
          timestamp: new Date().toISOString(),
        },
      };
    }

    return {
      ...base,
      aiCall: {
        id: `ai_asset_${Date.now()}`,
        role: 'coder',
        modelTag: resolvedTag,
        task: 'Generate custom Blender bpy prompt prop script',
        inputPreview: spec.originalPrompt.slice(0, 140),
        outputPreview: res.text.slice(0, 200),
        status: 'FAILED',
        durationMs: res.durationMs,
        error: res.error ?? 'Generated Python did not pass safety/bpy validation.',
        generatedFilePaths: [],
        timestamp: new Date().toISOString(),
      },
    };
  }
}
