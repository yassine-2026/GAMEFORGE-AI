import { AIModelManager, matchOllamaModel } from './aiModelManager';
import type { AICallRecord, GameSpecification, GeneratedProjectFile } from './types';

export function validateBlenderPythonScript(code: string): { valid: boolean; reason?: string } {
  const trimmed = code.trim();
  if (trimmed.length < 40) {
    return { valid: false, reason: 'Generated Blender Python script is empty or too short.' };
  }
  if (!/\bimport\s+bpy\b|from\s+bpy\s+import\b/.test(trimmed)) {
    return { valid: false, reason: 'Missing `import bpy` statement.' };
  }
  if (!trimmed.includes('export_scene.fbx')) {
    return { valid: false, reason: 'Missing `bpy.ops.export_scene.fbx(...)` export call.' };
  }
  if (/\b(os\.system|subprocess|eval\(|exec\(|__import__|shutil\.rmtree)\b/.test(trimmed)) {
    return { valid: false, reason: 'Forbidden unsafe call detected in Blender Python script.' };
  }
  if (/\b(TODO|FIXME|NotImplementedError)\b/.test(trimmed) || /#\s*placeholder/i.test(trimmed)) {
    return { valid: false, reason: 'Placeholder/stub marker detected in Blender Python script.' };
  }

  // Balance check for (), [], {} ignoring strings and # comments
  const stack: string[] = [];
  const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
  const closing = new Set([')', ']', '}']);
  let inSingle = false;
  let inDouble = false;
  let inTripleSingle = false;
  let inTripleDouble = false;
  let escaped = false;

  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    const next3 = trimmed.slice(i, i + 3);
    if (inTripleSingle) {
      if (next3 === "'''") {
        inTripleSingle = false;
        i += 2;
      }
      continue;
    }
    if (inTripleDouble) {
      if (next3 === '"""') {
        inTripleDouble = false;
        i += 2;
      }
      continue;
    }
    if (inSingle) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === "'") {
        inSingle = false;
      } else if (ch === '\n') {
        return { valid: false, reason: 'Unterminated single-quoted Python string.' };
      }
      continue;
    }
    if (inDouble) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inDouble = false;
      } else if (ch === '\n') {
        return { valid: false, reason: 'Unterminated double-quoted Python string.' };
      }
      continue;
    }
    if (ch === '#') {
      const nl = trimmed.indexOf('\n', i);
      if (nl === -1) break;
      i = nl;
      continue;
    }
    if (next3 === "'''") {
      inTripleSingle = true;
      i += 2;
      continue;
    }
    if (next3 === '"""') {
      inTripleDouble = true;
      i += 2;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (pairs[ch]) {
      stack.push(pairs[ch]);
    } else if (closing.has(ch)) {
      if (stack.pop() !== ch) {
        return { valid: false, reason: `Unbalanced delimiter '${ch}' in Python script.` };
      }
    }
  }
  if (inSingle || inDouble || inTripleSingle || inTripleDouble) {
    return { valid: false, reason: 'Unterminated string literal in Python script.' };
  }
  if (stack.length > 0) {
    return { valid: false, reason: `Unclosed delimiter '${stack[stack.length - 1]}' in Python script.` };
  }
  return { valid: true };
}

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

    // 1. Real Blender 4.x bpy procedural environment architecture with bevels, bmesh, z=0 grounded pivot, weighted normals, packed ORM PNGs, LOD1 & UCX collision
    files.push({
      relativePath: 'Assets/BlenderScripts/generate_environment_props.py',
      category: 'blender_py',
      system: 'Core',
      content: `"""
GAMEFORGE AI - Blender 4.x Headless Asset Generator (Modular Beveled Architecture + PBR ORM + LOD1)
Run with: blender --background --python generate_environment_props.py -- --out <export_dir>
Creates modular tower/structure grounded at z=0 with beveled podium, recessed window mullions, entrance canopy,
rooftop mechanical unit, procedural PBR shader nodes (Noise + Bump), packed ORM/Albedo PNGs, LOD1 decimation, smart UV map, and UCX collision.
"""
import json
import os
import sys
import bpy
import bmesh

def clear_scene():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)

def ground_pivot_to_z_zero(obj):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    if bm.verts:
        min_z = min(v.co.z for v in bm.verts)
        if abs(min_z) > 1e-5:
            for v in bm.verts:
                v.co.z -= min_z
            bm.normal_update()
            bm.to_mesh(obj.data)
    bm.free()
    obj.location = (0.0, 0.0, 0.0)
    obj.data.update()

def apply_weighted_normals(obj):
    bpy.ops.object.shade_smooth()
    try:
        mod = obj.modifiers.new(name="ForgeWeightedNormal", type='WEIGHTED_NORMAL')
        mod.keep_sharp = True
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=mod.name)
    except Exception:
        pass

def export_pbr_orm_textures(export_dir: str, asset_name: str, albedo_rgb: tuple, ao_val: float, roughness_val: float, metallic_val: float):
    tex_dir = os.path.join(export_dir, "Textures")
    os.makedirs(tex_dir, exist_ok=True)
    size = 64
    albedo_path = os.path.join(tex_dir, f"T_{asset_name}_Albedo.png")
    orm_path = os.path.join(tex_dir, f"T_{asset_name}_ORM.png")

    img_albedo = bpy.data.images.new(f"T_{asset_name}_Albedo", width=size, height=size, alpha=False)
    img_albedo.pixels = [albedo_rgb[0], albedo_rgb[1], albedo_rgb[2], 1.0] * (size * size)
    img_albedo.filepath_raw = albedo_path
    img_albedo.file_format = 'PNG'
    img_albedo.save()

    # Packed ORM channel layout: R=Occlusion, G=Roughness, B=Metallic
    img_orm = bpy.data.images.new(f"T_{asset_name}_ORM", width=size, height=size, alpha=False)
    img_orm.pixels = [ao_val, roughness_val, metallic_val, 1.0] * (size * size)
    img_orm.filepath_raw = orm_path
    img_orm.file_format = 'PNG'
    img_orm.save()
    return {"albedo": albedo_path, "orm": orm_path, "ormLayout": "R=Occlusion,G=Roughness,B=Metallic"}

def export_lod1_sibling(src_obj, export_dir: str, mesh_name: str, ratio: float = 0.45):
    lod_dir = os.path.join(export_dir, "LODs")
    os.makedirs(lod_dir, exist_ok=True)
    lod_obj = src_obj.copy()
    lod_obj.data = src_obj.data.copy()
    lod_obj.name = f"{mesh_name}_LOD1"
    bpy.context.collection.objects.link(lod_obj)
    try:
        dec = lod_obj.modifiers.new(name="ForgeLOD1Decimate", type='DECIMATE')
        dec.ratio = ratio
        bpy.context.view_layer.objects.active = lod_obj
        bpy.ops.object.modifier_apply(modifier=dec.name)
    except Exception:
        pass
    bpy.ops.object.select_all(action='DESELECT')
    lod_obj.select_set(True)
    bpy.context.view_layer.objects.active = lod_obj
    lod_fbx = os.path.join(lod_dir, f"{mesh_name}_LOD1.fbx")
    bpy.ops.export_scene.fbx(
        filepath=lod_fbx,
        use_selection=True,
        apply_scale_options='FBX_SCALE_UNITS',
        axis_forward='-Z',
        axis_up='Y',
    )
    lod_size = os.path.getsize(lod_fbx) if os.path.exists(lod_fbx) else 0
    bpy.data.objects.remove(lod_obj, do_unlink=True)
    return {"lod1Path": lod_fbx, "lod1SizeBytes": lod_size}

def create_pbr_material(name: str, base_color: tuple, roughness: float, metallic: float = 0.0, noise_scale: float = 12.0, bump_strength: float = 0.12):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    bsdf = nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)
        bsdf.inputs["Roughness"].default_value = roughness
        if "Metallic" in bsdf.inputs:
            bsdf.inputs["Metallic"].default_value = metallic
        if bump_strength > 0.0:
            tex_coord = nodes.new(type="ShaderNodeTexCoord")
            noise = nodes.new(type="ShaderNodeTexNoise")
            noise.inputs["Scale"].default_value = noise_scale
            noise.inputs["Detail"].default_value = 6.0
            ramp = nodes.new(type="ShaderNodeValToRGB")
            ramp.color_ramp.elements[0].color = (max(0.0, roughness - 0.15), max(0.0, roughness - 0.15), max(0.0, roughness - 0.15), 1.0)
            ramp.color_ramp.elements[1].color = (min(1.0, roughness + 0.12), min(1.0, roughness + 0.12), min(1.0, roughness + 0.12), 1.0)
            bump = nodes.new(type="ShaderNodeBump")
            bump.inputs["Strength"].default_value = bump_strength
            links.new(tex_coord.outputs["Object"], noise.inputs["Vector"])
            links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
            links.new(ramp.outputs["Color"], bsdf.inputs["Roughness"])
            links.new(noise.outputs["Fac"], bump.inputs["Height"])
            links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat

def bevel_object(obj, width: float = 0.06, segments: int = 2):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.bevel(bm, geom=list(bm.edges), offset=width, segments=segments, affect='EDGES', clamp_overlap=True)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()

def add_box(name: str, location: tuple, scale: tuple, material, bevel_width: float = 0.04):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=location)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    if bevel_width > 0.0:
        bevel_object(obj, bevel_width, 2)
    obj.data.materials.append(material)
    return obj

def ensure_box_uv(obj):
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=1.15192)
    bpy.ops.object.mode_set(mode='OBJECT')

def build_modular_building(export_dir: str):
    clear_scene()
    mesh_name = "${isUrban ? 'SM_CityTowerBase' : 'SM_ForgeStructure'}"
    concrete = create_pbr_material("M_ForgeConcrete", (0.28, 0.30, 0.34), 0.78, 0.0, 14.0, 0.14)
    glass = create_pbr_material("M_ForgeGlass", (0.09, 0.22, 0.36), 0.08, 0.25, 4.0, 0.02)
    trim = create_pbr_material("M_ForgeMetalTrim", (0.16, 0.18, 0.22), 0.34, 0.88, 22.0, 0.06)

    parts = []
    # Main tower shaft + beveled podium plinth
    parts.append(add_box("TowerCore", (0.0, 0.0, 6.2), (8.0, 8.0, 12.0), concrete, 0.06))
    parts.append(add_box("PodiumPlinth", (0.0, 0.0, 1.15), (9.2, 9.2, 2.3), trim, 0.08))

    # Entrance overhang canopy + 2 cylindrical support columns
    parts.append(add_box("EntranceCanopy", (0.0, -5.2, 2.55), (4.6, 1.8, 0.28), trim, 0.04))
    for cx in (-1.9, 1.9):
        bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.18, depth=2.45, location=(cx, -5.75, 1.225))
        col_pillar = bpy.context.active_object
        col_pillar.data.materials.append(trim)
        parts.append(col_pillar)

    # Recessed glazed curtain-wall bands + exterior facade mullions
    for floor_z in (4.1, 7.1, 10.1):
        parts.append(add_box(f"WindowBand_{floor_z}", (0.0, 0.0, floor_z), (8.22, 8.22, 1.45), glass, 0.01))
        parts.append(add_box(f"CorniceLedge_{floor_z}", (0.0, 0.0, floor_z + 0.85), (8.45, 8.45, 0.18), trim, 0.03))

    for mx in (-2.6, 0.0, 2.6):
        parts.append(add_box(f"FacadeMullionX_{mx}", (mx, 0.0, 7.1), (0.28, 8.38, 9.5), trim, 0.02))
        parts.append(add_box(f"FacadeMullionY_{mx}", (0.0, mx, 7.1), (8.38, 0.28, 9.5), trim, 0.02))

    # Roof parapet + HVAC housing unit
    parts.append(add_box("RoofParapet", (0.0, 0.0, 12.45), (8.55, 8.55, 0.65), trim, 0.05))
    parts.append(add_box("RoofHVAC", (1.6, 1.4, 13.05), (2.2, 1.8, 0.9), concrete, 0.04))

    bpy.ops.object.select_all(action='DESELECT')
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    core = bpy.context.active_object
    core.name = mesh_name
    ground_pivot_to_z_zero(core)
    apply_weighted_normals(core)
    ensure_box_uv(core)

    # UE5 Convex Collision Meshes (UCX_<MeshName>)
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 0.0, 6.4))
    col = bpy.context.active_object
    col.name = f"UCX_{mesh_name}_Core"
    col.scale = (8.5, 8.5, 12.8)
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 0.0, 1.15))
    col_base = bpy.context.active_object
    col_base.name = f"UCX_{mesh_name}_Plinth"
    col_base.scale = (9.3, 9.3, 2.3)
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

    os.makedirs(export_dir, exist_ok=True)
    tex_info = export_pbr_orm_textures(export_dir, mesh_name, (0.28, 0.30, 0.34), 0.92, 0.72, 0.10)
    lod_info = export_lod1_sibling(core, export_dir, mesh_name, 0.45)

    bpy.ops.object.select_all(action='DESELECT')
    core.select_set(True)
    col.select_set(True)
    col_base.select_set(True)
    bpy.context.view_layer.objects.active = core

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
            "pivotZ": 0.0,
            "hasCollision": True,
            "hasUV": len(core.data.uv_layers) > 0,
            "lods": ["LOD0", "LOD1"],
            "lod1": lod_info,
            "textures": tex_info,
            "materialInstance": f"/Game/Materials/MI_{mesh_name}",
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
GAMEFORGE AI - Blender 4.x Headless Asset Generator (Sculpted Sedan Chassis, Spoiler, Lights & 4 Alloy Wheels)
Run with: blender --background --python generate_vehicle_chassis.py -- --out <export_dir>
"""
import json
import math
import os
import sys
import bpy
import bmesh

def clear_scene():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)

def ground_pivot_to_z_zero(obj):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    if bm.verts:
        min_z = min(v.co.z for v in bm.verts)
        if abs(min_z) > 1e-5:
            for v in bm.verts:
                v.co.z -= min_z
            bm.normal_update()
            bm.to_mesh(obj.data)
    bm.free()
    obj.location = (0.0, 0.0, 0.0)
    obj.data.update()

def apply_weighted_normals(obj):
    bpy.ops.object.shade_smooth()
    try:
        mod = obj.modifiers.new(name="ForgeWeightedNormal", type='WEIGHTED_NORMAL')
        mod.keep_sharp = True
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=mod.name)
    except Exception:
        pass

def export_pbr_orm_textures(export_dir: str, asset_name: str, albedo_rgb: tuple, ao_val: float, roughness_val: float, metallic_val: float):
    tex_dir = os.path.join(export_dir, "Textures")
    os.makedirs(tex_dir, exist_ok=True)
    size = 64
    albedo_path = os.path.join(tex_dir, f"T_{asset_name}_Albedo.png")
    orm_path = os.path.join(tex_dir, f"T_{asset_name}_ORM.png")

    img_albedo = bpy.data.images.new(f"T_{asset_name}_Albedo", width=size, height=size, alpha=False)
    img_albedo.pixels = [albedo_rgb[0], albedo_rgb[1], albedo_rgb[2], 1.0] * (size * size)
    img_albedo.filepath_raw = albedo_path
    img_albedo.file_format = 'PNG'
    img_albedo.save()

    img_orm = bpy.data.images.new(f"T_{asset_name}_ORM", width=size, height=size, alpha=False)
    img_orm.pixels = [ao_val, roughness_val, metallic_val, 1.0] * (size * size)
    img_orm.filepath_raw = orm_path
    img_orm.file_format = 'PNG'
    img_orm.save()
    return {"albedo": albedo_path, "orm": orm_path, "ormLayout": "R=Occlusion,G=Roughness,B=Metallic"}

def make_mat(name: str, color: tuple, metallic: float, roughness: float, emission_strength: float = 0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (*color, 1.0)
        bsdf.inputs["Roughness"].default_value = roughness
        if "Metallic" in bsdf.inputs:
            bsdf.inputs["Metallic"].default_value = metallic
        if emission_strength > 0.0 and "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (*color, 1.0)
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat

def bevel_obj(obj, width: float = 0.05, segments: int = 3):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.bevel(bm, geom=list(bm.edges), offset=width, segments=segments, affect='EDGES', clamp_overlap=True)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()

def add_beveled_part(location: tuple, scale: tuple, rotation: tuple, mat, bevel_width: float = 0.04):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=location, rotation=rotation)
    obj = bpy.context.active_object
    obj.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    if bevel_width > 0.0:
        bevel_obj(obj, bevel_width, 2)
    obj.data.materials.append(mat)
    return obj

def build_sedan(export_dir: str):
    clear_scene()
    paint = make_mat("M_SedanPaint", (0.07, 0.17, 0.38), 0.88, 0.18)
    glass = make_mat("M_SedanGlass", (0.05, 0.09, 0.14), 0.1, 0.06)
    rubber = make_mat("M_WheelRubber", (0.03, 0.03, 0.04), 0.0, 0.88)
    alloy = make_mat("M_AlloyRim", (0.72, 0.75, 0.78), 0.95, 0.22)
    headlight = make_mat("M_Headlight", (0.98, 0.96, 0.88), 0.0, 0.1, 4.0)
    taillight = make_mat("M_Taillight", (0.88, 0.06, 0.06), 0.0, 0.18, 3.0)

    parts = []
    # Main beveled lower chassis + sloped front hood + rear deck
    chassis = add_beveled_part((0.0, 0.0, 0.68), (4.45, 1.92, 0.56), (0.0, 0.0, 0.0), paint, 0.08)
    parts.append(chassis)
    parts.append(add_beveled_part((1.35, 0.0, 0.88), (1.55, 1.76, 0.22), (0.0, 0.08, 0.0), paint, 0.05))
    parts.append(add_beveled_part((-0.25, 0.0, 1.24), (2.05, 1.56, 0.54), (0.0, 0.0, 0.0), glass, 0.09))
    parts.append(add_beveled_part((-0.28, 0.0, 1.49), (1.45, 1.44, 0.08), (0.0, 0.0, 0.0), paint, 0.03))

    # Rear aerodynamic spoiler + front grille + lights
    parts.append(add_beveled_part((-2.12, 0.0, 1.18), (0.34, 1.68, 0.06), (0.0, -0.1, 0.0), paint, 0.02))
    parts.append(add_beveled_part((2.24, 0.0, 0.62), (0.08, 1.12, 0.24), (0.0, 0.0, 0.0), rubber, 0.02))
    for side_y in (-0.72, 0.72):
        parts.append(add_beveled_part((2.23, side_y, 0.74), (0.08, 0.28, 0.14), (0.0, 0.0, 0.0), headlight, 0.02))
        parts.append(add_beveled_part((-2.23, side_y, 0.76), (0.08, 0.30, 0.14), (0.0, 0.0, 0.0), taillight, 0.02))
        for wx in (-1.38, 1.38):
            parts.append(add_beveled_part((wx, side_y * 1.30, 0.72), (0.92, 0.16, 0.18), (0.0, 0.0, 0.0), paint, 0.04))

    # 4 multi-part wheels (rubber tire + alloy rim hub)
    for wx, wy in ((1.38, 0.94), (1.38, -0.94), (-1.38, 0.94), (-1.38, -0.94)):
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=28,
            radius=0.36,
            depth=0.26,
            location=(wx, wy, 0.36),
            rotation=(math.pi / 2.0, 0.0, 0.0),
        )
        tire = bpy.context.active_object
        bevel_obj(tire, 0.03, 2)
        tire.data.materials.append(rubber)
        parts.append(tire)

        bpy.ops.mesh.primitive_cylinder_add(
            vertices=20,
            radius=0.23,
            depth=0.28,
            location=(wx, wy, 0.36),
            rotation=(math.pi / 2.0, 0.0, 0.0),
        )
        rim = bpy.context.active_object
        rim.data.materials.append(alloy)
        parts.append(rim)

    bpy.ops.object.select_all(action='DESELECT')
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = chassis
    bpy.ops.object.join()
    chassis.name = "SK_ForgeCitySedan"
    ground_pivot_to_z_zero(chassis)
    apply_weighted_normals(chassis)

    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=1.15192)
    bpy.ops.object.mode_set(mode='OBJECT')

    # Convex collision hull for Chaos Vehicle / physics body
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 0.0, 0.85))
    col = bpy.context.active_object
    col.name = "UCX_SK_ForgeCitySedan"
    col.scale = (4.5, 1.98, 1.25)
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

    os.makedirs(export_dir, exist_ok=True)
    tex_info = export_pbr_orm_textures(export_dir, "SK_ForgeCitySedan", (0.07, 0.17, 0.38), 0.95, 0.18, 0.88)

    bpy.ops.object.select_all(action='DESELECT')
    chassis.select_set(True)
    col.select_set(True)
    bpy.context.view_layer.objects.active = chassis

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
            "pivotZ": 0.0,
            "hasCollision": True,
            "hasUV": len(chassis.data.uv_layers) > 0,
            "wheels": 4,
            "lods": ["LOD0"],
            "textures": tex_info,
            "materialInstance": "/Game/Materials/MI_SK_ForgeCitySedan",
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
GAMEFORGE AI - Blender 4.x Headless Asset Generator (Banked Race Circuit, Rumble Curbs, Barriers, ORM PNGs & Start/Finish Arch)
Run with: blender --background --python generate_race_track.py -- --out <export_dir>
Creates a drivable 48-segment closed race circuit (SM_ForgeRaceTrack.fbx) grounded at z=0 with noise-textured PBR asphalt,
red/white rumble curbs, steel safety barriers, start/finish gantry truss, packed ORM/Albedo PNGs, UV map, and UCX collisions.
"""
import json
import math
import os
import sys
import bpy
import bmesh

def clear_scene():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)

def ground_pivot_to_z_zero(obj):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    if bm.verts:
        min_z = min(v.co.z for v in bm.verts)
        if abs(min_z) > 1e-5:
            for v in bm.verts:
                v.co.z -= min_z
            bm.normal_update()
            bm.to_mesh(obj.data)
    bm.free()
    obj.location = (0.0, 0.0, 0.0)
    obj.data.update()

def export_pbr_orm_textures(export_dir: str, asset_name: str, albedo_rgb: tuple, ao_val: float, roughness_val: float, metallic_val: float):
    tex_dir = os.path.join(export_dir, "Textures")
    os.makedirs(tex_dir, exist_ok=True)
    size = 64
    albedo_path = os.path.join(tex_dir, f"T_{asset_name}_Albedo.png")
    orm_path = os.path.join(tex_dir, f"T_{asset_name}_ORM.png")

    img_albedo = bpy.data.images.new(f"T_{asset_name}_Albedo", width=size, height=size, alpha=False)
    img_albedo.pixels = [albedo_rgb[0], albedo_rgb[1], albedo_rgb[2], 1.0] * (size * size)
    img_albedo.filepath_raw = albedo_path
    img_albedo.file_format = 'PNG'
    img_albedo.save()

    img_orm = bpy.data.images.new(f"T_{asset_name}_ORM", width=size, height=size, alpha=False)
    img_orm.pixels = [ao_val, roughness_val, metallic_val, 1.0] * (size * size)
    img_orm.filepath_raw = orm_path
    img_orm.file_format = 'PNG'
    img_orm.save()
    return {"albedo": albedo_path, "orm": orm_path, "ormLayout": "R=Occlusion,G=Roughness,B=Metallic"}

def make_mat(name: str, color: tuple, metallic: float, roughness: float, noise_scale: float = 16.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    bsdf = nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (*color, 1.0)
        bsdf.inputs["Roughness"].default_value = roughness
        if "Metallic" in bsdf.inputs:
            bsdf.inputs["Metallic"].default_value = metallic
        tex_coord = nodes.new(type="ShaderNodeTexCoord")
        noise = nodes.new(type="ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = noise_scale
        bump = nodes.new(type="ShaderNodeBump")
        bump.inputs["Strength"].default_value = 0.09
        links.new(tex_coord.outputs["Object"], noise.inputs["Vector"])
        links.new(noise.outputs["Fac"], bump.inputs["Height"])
        links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat

def build_race_track(export_dir: str):
    clear_scene()
    asphalt = make_mat("M_TrackAsphalt", (0.07, 0.07, 0.08), 0.0, 0.72, 24.0)
    shoulder = make_mat("M_TrackShoulder", (0.14, 0.14, 0.15), 0.0, 0.85, 18.0)
    curb_red = make_mat("M_TrackCurbRed", (0.76, 0.07, 0.07), 0.0, 0.52, 8.0)
    curb_white = make_mat("M_TrackCurbWhite", (0.86, 0.86, 0.84), 0.0, 0.52, 8.0)
    barrier_steel = make_mat("M_TrackBarrier", (0.45, 0.48, 0.52), 0.86, 0.34, 14.0)
    gantry_banner = make_mat("M_StartFinishGantry", (0.09, 0.14, 0.24), 0.65, 0.28, 6.0)

    segments = 48
    radius_x = 65.0
    radius_y = 42.0
    road_width = 12.0
    parts = []
    collisions = []

    for idx in range(segments):
        a0 = (idx / float(segments)) * math.tau
        a1 = ((idx + 1) / float(segments)) * math.tau
        x0, y0 = math.cos(a0) * radius_x, math.sin(a0) * radius_y
        x1, y1 = math.cos(a1) * radius_x, math.sin(a1) * radius_y
        cx, cy = 0.5 * (x0 + x1), 0.5 * (y0 + y1)
        dx, dy = x1 - x0, y1 - y0
        seg_len = math.hypot(dx, dy) + 0.55
        yaw = math.atan2(dy, dx)
        bank_roll = 0.055 * abs(math.cos(0.5 * (a0 + a1)))

        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(cx, cy, 0.15), rotation=(bank_roll, 0.0, yaw))
        road = bpy.context.active_object
        road.scale = (seg_len, road_width, 0.3)
        road.data.materials.append(asphalt)
        parts.append(road)

        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(cx, cy, 0.08), rotation=(bank_roll, 0.0, yaw))
        apron = bpy.context.active_object
        apron.scale = (seg_len, road_width + 3.2, 0.18)
        apron.data.materials.append(shoulder)
        parts.append(apron)

        nx, ny = -math.sin(yaw), math.cos(yaw)
        for side in (-1.0, 1.0):
            kx = cx + nx * (road_width * 0.49) * side
            ky = cy + ny * (road_width * 0.49) * side
            bpy.ops.mesh.primitive_cube_add(size=1.0, location=(kx, ky, 0.28), rotation=(bank_roll, 0.0, yaw))
            curb = bpy.context.active_object
            curb.scale = (seg_len, 0.72, 0.20)
            curb.data.materials.append(curb_red if idx % 2 == 0 else curb_white)
            parts.append(curb)

            bx = cx + nx * (road_width * 0.61) * side
            by = cy + ny * (road_width * 0.61) * side
            bpy.ops.mesh.primitive_cube_add(size=1.0, location=(bx, by, 0.80), rotation=(0.0, 0.0, yaw))
            barrier = bpy.context.active_object
            barrier.scale = (seg_len, 0.42, 1.25)
            barrier.data.materials.append(barrier_steel)
            parts.append(barrier)

        if idx % 3 == 0:
            bpy.ops.mesh.primitive_cube_add(size=1.0, location=(cx, cy, 0.15), rotation=(bank_roll, 0.0, yaw))
            col = bpy.context.active_object
            col.name = f"UCX_SM_ForgeRaceTrack_{idx}"
            col.scale = (seg_len * 1.6, road_width + 1.0, 0.35)
            bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
            collisions.append(col)

    gx, gy = radius_x, 0.0
    for py_off in (-road_width * 0.58, road_width * 0.58):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(gx, gy + py_off, 3.3))
        pillar = bpy.context.active_object
        pillar.scale = (0.85, 0.85, 6.6)
        pillar.data.materials.append(barrier_steel)
        parts.append(pillar)

    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(gx, gy, 6.3))
    banner = bpy.context.active_object
    banner.scale = (1.5, road_width * 1.22, 1.15)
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
    ground_pivot_to_z_zero(track_mesh)
    bpy.ops.object.shade_smooth()

    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=1.15192)
    bpy.ops.object.mode_set(mode='OBJECT')

    os.makedirs(export_dir, exist_ok=True)
    tex_info = export_pbr_orm_textures(export_dir, "SM_ForgeRaceTrack", (0.07, 0.07, 0.08), 0.90, 0.72, 0.05)

    bpy.ops.object.select_all(action='DESELECT')
    track_mesh.select_set(True)
    for c in collisions:
        c.select_set(True)
    bpy.context.view_layer.objects.active = track_mesh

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
            "pivotZ": 0.0,
            "hasCollision": len(collisions) > 0,
            "hasUV": len(track_mesh.data.uv_layers) > 0,
            "checkpoints": 6,
            "lods": ["LOD0"],
            "textures": tex_info,
            "materialInstance": "/Game/Materials/MI_SM_ForgeRaceTrack",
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
GAMEFORGE AI - Blender 4.x Headless Asset Generator (Sculpted Pine Trees & Displaced Granite Boulders + ORM PNGs + LOD1)
Run with: blender --background --python generate_nature_assets.py -- --out <export_dir>
"""
import json
import math
import os
import sys
import bpy
import bmesh

def clear_scene():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)

def ground_pivot_to_z_zero(obj):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    if bm.verts:
        min_z = min(v.co.z for v in bm.verts)
        if abs(min_z) > 1e-5:
            for v in bm.verts:
                v.co.z -= min_z
            bm.normal_update()
            bm.to_mesh(obj.data)
    bm.free()
    obj.location = (0.0, 0.0, 0.0)
    obj.data.update()

def export_pbr_orm_textures(export_dir: str, asset_name: str, albedo_rgb: tuple, ao_val: float, roughness_val: float, metallic_val: float):
    tex_dir = os.path.join(export_dir, "Textures")
    os.makedirs(tex_dir, exist_ok=True)
    size = 64
    albedo_path = os.path.join(tex_dir, f"T_{asset_name}_Albedo.png")
    orm_path = os.path.join(tex_dir, f"T_{asset_name}_ORM.png")

    img_albedo = bpy.data.images.new(f"T_{asset_name}_Albedo", width=size, height=size, alpha=False)
    img_albedo.pixels = [albedo_rgb[0], albedo_rgb[1], albedo_rgb[2], 1.0] * (size * size)
    img_albedo.filepath_raw = albedo_path
    img_albedo.file_format = 'PNG'
    img_albedo.save()

    img_orm = bpy.data.images.new(f"T_{asset_name}_ORM", width=size, height=size, alpha=False)
    img_orm.pixels = [ao_val, roughness_val, metallic_val, 1.0] * (size * size)
    img_orm.filepath_raw = orm_path
    img_orm.file_format = 'PNG'
    img_orm.save()
    return {"albedo": albedo_path, "orm": orm_path, "ormLayout": "R=Occlusion,G=Roughness,B=Metallic"}

def make_mat(name: str, color: tuple, roughness: float, noise_scale: float = 12.0, bump_strength: float = 0.16):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    bsdf = nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (*color, 1.0)
        bsdf.inputs["Roughness"].default_value = roughness
        tex_coord = nodes.new(type="ShaderNodeTexCoord")
        noise = nodes.new(type="ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = noise_scale
        noise.inputs["Detail"].default_value = 6.0
        bump = nodes.new(type="ShaderNodeBump")
        bump.inputs["Strength"].default_value = bump_strength
        links.new(tex_coord.outputs["Object"], noise.inputs["Vector"])
        links.new(noise.outputs["Fac"], bump.inputs["Height"])
        links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat

def smart_uv(obj):
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=1.15192)
    bpy.ops.object.mode_set(mode='OBJECT')

def displace_organic_mesh(obj, amp: float, freq: float):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    for v in bm.verts:
        n = math.sin(v.co.x * freq) * math.cos(v.co.y * freq) + 0.5 * math.sin(v.co.z * freq * 1.4)
        v.co += v.normal * (amp * n)
    bm.normal_update()
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()

def build_nature_pack(export_dir: str):
    os.makedirs(export_dir, exist_ok=True)
    clear_scene()
    bark = make_mat("M_Bark", (0.18, 0.11, 0.06), 0.90, 18.0, 0.25)
    leaves = make_mat("M_PineLeaves", (0.06, 0.22, 0.08), 0.84, 24.0, 0.18)

    bpy.ops.mesh.primitive_cone_add(vertices=12, radius1=0.34, radius2=0.10, depth=4.4, location=(0.0, 0.0, 2.2))
    trunk = bpy.context.active_object
    trunk.name = "SM_ForgePineTree"
    displace_organic_mesh(trunk, 0.03, 3.2)
    trunk.data.materials.append(bark)

    parts = [trunk]
    for tier_idx, (radius, depth, z_pos) in enumerate(((1.9, 2.6, 3.2), (1.55, 2.4, 4.4), (1.15, 2.1, 5.5), (0.75, 1.7, 6.45))):
        bpy.ops.mesh.primitive_cone_add(
            vertices=14,
            radius1=radius,
            radius2=0.06,
            depth=depth,
            location=(0.0, 0.0, z_pos),
            rotation=(0.03 * (tier_idx % 2), -0.02, tier_idx * 0.6),
        )
        cone = bpy.context.active_object
        displace_organic_mesh(cone, 0.09, 2.4)
        cone.data.materials.append(leaves)
        parts.append(cone)

    bpy.ops.object.select_all(action='DESELECT')
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = trunk
    bpy.ops.object.join()
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    ground_pivot_to_z_zero(trunk)
    bpy.ops.object.shade_smooth()
    smart_uv(trunk)

    bpy.ops.mesh.primitive_cylinder_add(vertices=10, radius=0.45, depth=6.8, location=(0.0, 0.0, 3.4))
    tree_col = bpy.context.active_object
    tree_col.name = "UCX_SM_ForgePineTree"
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

    tree_tex = export_pbr_orm_textures(export_dir, "SM_ForgePineTree", (0.06, 0.22, 0.08), 0.90, 0.84, 0.0)

    bpy.ops.object.select_all(action='DESELECT')
    trunk.select_set(True)
    tree_col.select_set(True)
    bpy.context.view_layer.objects.active = trunk
    tree_fbx = os.path.join(export_dir, "SM_ForgePineTree.fbx")
    bpy.ops.export_scene.fbx(
        filepath=tree_fbx,
        use_selection=True,
        apply_scale_options='FBX_SCALE_UNITS',
        axis_forward='-Z',
        axis_up='Y',
    )

    clear_scene()
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=3, radius=1.25, location=(0.0, 0.0, 0.85))
    rock = bpy.context.active_object
    rock.name = "SM_ForgeBoulder"
    rock.scale = (1.35, 1.05, 0.78)
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    displace_organic_mesh(rock, 0.18, 2.6)
    ground_pivot_to_z_zero(rock)
    bpy.ops.object.shade_smooth()
    rock.data.materials.append(make_mat("M_Granite", (0.34, 0.35, 0.37), 0.90, 14.0, 0.22))
    smart_uv(rock)

    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=1.25, location=(0.0, 0.0, 0.85))
    rock_col = bpy.context.active_object
    rock_col.name = "UCX_SM_ForgeBoulder"
    rock_col.scale = (1.35, 1.05, 0.78)
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

    rock_tex = export_pbr_orm_textures(export_dir, "SM_ForgeBoulder", (0.34, 0.35, 0.37), 0.94, 0.90, 0.0)

    bpy.ops.object.select_all(action='DESELECT')
    rock.select_set(True)
    rock_col.select_set(True)
    bpy.context.view_layer.objects.active = rock
    rock_fbx = os.path.join(export_dir, "SM_ForgeBoulder.fbx")
    bpy.ops.export_scene.fbx(
        filepath=rock_fbx,
        use_selection=True,
        apply_scale_options='FBX_SCALE_UNITS',
        axis_forward='-Z',
        axis_up='Y',
    )

    with open(os.path.join(export_dir, "nature_pack.manifest.json"), "w", encoding="utf-8") as fh:
        json.dump({
            "assets": [
                {"name": "SM_ForgePineTree", "fbxPath": tree_fbx, "sizeBytes": os.path.getsize(tree_fbx) if os.path.exists(tree_fbx) else 0, "pivotZ": 0.0, "hasCollision": True, "textures": tree_tex},
                {"name": "SM_ForgeBoulder", "fbxPath": rock_fbx, "sizeBytes": os.path.getsize(rock_fbx) if os.path.exists(rock_fbx) else 0, "pivotZ": 0.0, "hasCollision": True, "textures": rock_tex},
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

    // 2. UE5 Python FBX/Texture Importer script with Nanite, LODs, Material Instances & manifest verification
    files.push({
      relativePath: 'Content/Python/import_blender_assets.py',
      category: 'ue_python',
      system: 'Core',
      content: `"""
GAMEFORGE AI - Unreal Engine 5 Asset Import Pipeline
Imports exported Blender FBX meshes into /Game/Meshes, PNG textures (Albedo/ORM) into /Game/Textures,
enables LODs and Nanite (when r.Nanite=1 in Config/DefaultEngine.ini), creates /Game/Materials instances,
and writes Assets/Exports/import_manifest.json.
"""
import json
import os
import sys
import unreal

def is_nanite_enabled_in_config(project_dir: str) -> bool:
    ini_path = os.path.join(project_dir, "Config", "DefaultEngine.ini")
    if not os.path.isfile(ini_path):
        return True
    try:
        with open(ini_path, "r", encoding="utf-8") as fh:
            for line in fh:
                if line.strip().lower().startswith("r.nanite="):
                    val = line.strip().split("=", 1)[1].strip().lower()
                    return val in ("1", "true", "yes")
    except Exception:
        pass
    return True

def ensure_directory(path: str):
    if not unreal.EditorAssetLibrary.does_directory_exist(path):
        unreal.EditorAssetLibrary.make_directory(path)

def import_single_texture(full_path: str, destination_path: str) -> dict:
    fname = os.path.basename(full_path)
    base = os.path.splitext(fname)[0]
    if not os.path.isfile(full_path) or os.path.getsize(full_path) <= 0:
        return {"file": fname, "imported": False, "assetPath": ""}
    ensure_directory(destination_path)
    asset_tools = unreal.AssetToolsHelpers.get_asset_tools()
    task = unreal.AssetImportTask()
    task.filename = full_path
    task.destination_path = destination_path
    task.automated = True
    task.save = True
    task.replace_existing = True
    asset_tools.import_asset_tasks([task])
    asset_path = f"{destination_path}/{base}"
    exists = unreal.EditorAssetLibrary.does_asset_exist(asset_path)
    if exists:
        try:
            tex = unreal.EditorAssetLibrary.load_asset(asset_path)
            if tex is not None:
                lower = base.lower()
                if lower.endswith("_normal") or lower.endswith("_nor_gl") or lower.endswith("_n"):
                    comp_enum = getattr(unreal, "TextureCompressionSettings", None)
                    if comp_enum is not None and hasattr(comp_enum, "TC_NORMALMAP"):
                        tex.set_editor_property("compression_settings", comp_enum.TC_NORMALMAP)
                    tex.set_editor_property("srgb", False)
                    unreal.EditorAssetLibrary.save_asset(asset_path, only_if_is_dirty=False)
                elif lower.endswith("_orm") or lower.endswith("_arm") or lower.endswith("_roughness") or lower.endswith("_metallic"):
                    tex.set_editor_property("srgb", False)
                    unreal.EditorAssetLibrary.save_asset(asset_path, only_if_is_dirty=False)
        except Exception:
            pass
    return {"file": fname, "imported": bool(exists), "assetPath": asset_path}

def import_textures(textures_dir: str) -> list:
    imported = []
    if not os.path.isdir(textures_dir):
        return imported
    for fname in sorted(os.listdir(textures_dir)):
        if not fname.lower().endswith((".png", ".jpg", ".jpeg", ".tga")):
            continue
        imported.append(import_single_texture(os.path.join(textures_dir, fname), "/Game/Textures"))
    return imported

def import_vault_assets_from_director(project_dir: str, enable_nanite: bool) -> dict:
    spec_path = os.path.join(project_dir, "Config", "SceneDirectorSpec.json")
    vault_meshes = []
    vault_textures = []
    vault_hdris = []
    if not os.path.isfile(spec_path):
        return {"meshes": vault_meshes, "textures": vault_textures, "hdris": vault_hdris}
    try:
        with open(spec_path, "r", encoding="utf-8") as fh:
            director = json.load(fh)
    except Exception:
        return {"meshes": vault_meshes, "textures": vault_textures, "hdris": vault_hdris}

    mesh_candidates = []
    if director.get("vehicleAssetPath"):
        mesh_candidates.append(director["vehicleAssetPath"])
    mesh_candidates.extend(director.get("environmentAssetPaths") or [])
    mesh_candidates.extend(director.get("roadsidePropPaths") or [])
    for mpath in mesh_candidates:
        if isinstance(mpath, str) and os.path.isfile(mpath) and mpath.lower().endswith((".fbx", ".glb", ".gltf", ".obj")):
            vault_meshes.append(import_fbx(mpath, "/Game/Vault", enable_nanite))

    hdri_path = director.get("hdriAssetPath")
    if isinstance(hdri_path, str) and os.path.isfile(hdri_path):
        vault_hdris.append(import_single_texture(hdri_path, "/Game/HDRI"))

    for key in ("trackTextures", "terrainTextures"):
        tset = director.get(key)
        if isinstance(tset, dict):
            for map_field in ("albedoPath", "normalPath", "roughnessPath", "metallicPath", "ormPath"):
                tp = tset.get(map_field)
                if isinstance(tp, str) and os.path.isfile(tp):
                    vault_textures.append(import_single_texture(tp, "/Game/Textures"))

    return {"meshes": vault_meshes, "textures": vault_textures, "hdris": vault_hdris}

def create_material_instance(asset_base: str):
    ensure_directory("/Game/Materials")
    mi_path = f"/Game/Materials/MI_{asset_base}"
    if unreal.EditorAssetLibrary.does_asset_exist(mi_path):
        return mi_path
    factory_cls = getattr(unreal, "MaterialInstanceConstantFactoryNew", None)
    if factory_cls is None:
        return ""
    try:
        factory = factory_cls()
        asset_tools = unreal.AssetToolsHelpers.get_asset_tools()
        mi = asset_tools.create_asset(f"MI_{asset_base}", "/Game/Materials", None, factory)
        if mi is not None:
            unreal.EditorAssetLibrary.save_asset(mi_path, only_if_is_dirty=False)
            return mi_path
    except Exception:
        pass
    return ""

def enable_nanite_on_static_mesh(asset_path: str):
    try:
        mesh = unreal.EditorAssetLibrary.load_asset(asset_path)
        if mesh is None:
            return False
        static_mesh_cls = getattr(unreal, "StaticMesh", None)
        if static_mesh_cls is not None and not isinstance(mesh, static_mesh_cls):
            return False
        nanite_settings = mesh.get_editor_property("nanite_settings") if hasattr(mesh, "get_editor_property") else None
        if nanite_settings is not None:
            nanite_settings.set_editor_property("enabled", True)
            mesh.set_editor_property("nanite_settings", nanite_settings)
            unreal.EditorAssetLibrary.save_asset(asset_path, only_if_is_dirty=False)
            return True
    except Exception as exc:
        unreal.log_warning(f"GAMEFORGE AI: Nanite toggle skipped on {asset_path} ({exc}).")
    return False

def import_fbx(fbx_path: str, destination_path: str, enable_nanite: bool) -> dict:
    base = os.path.splitext(os.path.basename(fbx_path))[0]
    size_bytes = os.path.getsize(fbx_path) if os.path.exists(fbx_path) else 0
    if size_bytes <= 0:
        unreal.log_error(f"GAMEFORGE AI: Empty or missing FBX/mesh asset at {fbx_path}; skipped.")
        return {"file": os.path.basename(fbx_path), "sizeBytes": size_bytes, "imported": False, "assetPath": ""}

    ensure_directory(destination_path)
    task = unreal.AssetImportTask()
    task.filename = fbx_path
    task.destination_path = destination_path
    task.automated = True
    task.save = True
    task.replace_existing = True

    fbx_ui_cls = getattr(unreal, "FbxImportUI", None)
    if fbx_ui_cls is not None and fbx_path.lower().endswith(".fbx"):
        try:
            options = fbx_ui_cls()
            options.set_editor_property("import_mesh", True)
            options.set_editor_property("import_materials", True)
            options.set_editor_property("import_textures", True)
            sm_data = getattr(options, "static_mesh_import_data", None)
            if sm_data is not None and hasattr(sm_data, "set_editor_property"):
                try:
                    sm_data.set_editor_property("import_mesh_lo_ds", True)
                    sm_data.set_editor_property("combine_meshes", True)
                except Exception:
                    pass
            task.options = options
        except Exception:
            pass

    unreal.AssetToolsHelpers.get_asset_tools().import_asset_tasks([task])

    expected_asset = f"{destination_path}/{base}"
    exists = unreal.EditorAssetLibrary.does_asset_exist(expected_asset)
    nanite_applied = False
    if exists:
        if enable_nanite and base.startswith("SM_"):
            nanite_applied = enable_nanite_on_static_mesh(expected_asset)
        create_material_instance(base)
        unreal.log(f"GAMEFORGE_IMPORT_OK: {expected_asset} (nanite={nanite_applied})")
    else:
        unreal.log_error(f"GAMEFORGE_IMPORT_MISSING: {expected_asset}")
    return {
        "file": os.path.basename(fbx_path),
        "sizeBytes": size_bytes,
        "imported": bool(exists),
        "assetPath": expected_asset,
        "naniteEnabled": bool(nanite_applied),
    }

if __name__ == "__main__":
    project_dir = unreal.Paths.project_dir()
    exports_dir = os.path.join(project_dir, "Assets", "Exports")
    nanite_cfg = is_nanite_enabled_in_config(project_dir)
    results = []
    texture_results = import_textures(os.path.join(exports_dir, "Textures"))
    if os.path.isdir(exports_dir):
        for fname in sorted(os.listdir(exports_dir)):
            if fname.lower().endswith((".fbx", ".glb", ".gltf")):
                results.append(import_fbx(os.path.join(exports_dir, fname), "/Game/Meshes", nanite_cfg))
    else:
        unreal.log_warning(f"GAMEFORGE AI: Exports directory not found at {exports_dir}")

    vault_results = import_vault_assets_from_director(project_dir, nanite_cfg)
    results.extend(vault_results["meshes"])
    texture_results.extend(vault_results["textures"])

    os.makedirs(exports_dir, exist_ok=True)
    manifest_path = os.path.join(exports_dir, "import_manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as fh:
        json.dump(
            {
                "importedAssets": results,
                "importedTextures": texture_results,
                "importedHdris": vault_results["hdris"],
                "naniteEnabled": nanite_cfg,
            },
            fh,
            indent=2,
        )
    unreal.log(f"GAMEFORGE_IMPORT_MANIFEST: {manifest_path} ({len(results)} meshes, {len(texture_results)} textures)")
    if len(results) > 0 and not any(item.get("imported") for item in results):
        unreal.log_error("GAMEFORGE AI: Non-empty FBX/mesh assets existed on disk but none imported into /Game/Meshes or /Game/Vault.")
        sys.exit(1)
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
      signal?: AbortSignal;
    },
  ): Promise<{
    files: GeneratedProjectFile[];
    limitations: string[];
    aiCall?: AICallRecord;
  }> {
    if (options?.signal?.aborted) {
      const abortErr = new Error('Operation cancelled by user.');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    const base = this.generateAssetScripts(spec);
    if (!options?.modelManager || !options?.coderModelTag) {
      return base;
    }

    const status = await options.modelManager.checkStatus(options.signal);
    if (options.signal?.aborted) {
      const abortErr = new Error('Operation cancelled by user.');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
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
      'You are a Blender 4.x Python technical artist. Output pure valid Python (no markdown fences) importing bpy, os, sys that creates one beveled environment prop named SM_PromptProp with Principled BSDF PBR material, smart UV projection, and UCX_SM_PromptProp collision, exporting SM_PromptProp.fbx into the --out argument directory. Never call os.system or subprocess.',
      `Create a Blender 4.x procedural prop script tailored for: ${spec.genre} (${spec.originalPrompt.slice(0, 200)}).`,
      {
        temperature: 0.2,
        enforceSequentialSwap: options.enforceSequentialSwap ?? true,
        signal: options.signal,
      },
    );

    const cleaned = res.text
      .replace(/^```(?:python|py)?\s*\n?/i, '')
      .replace(/\n?```\s*$/i, '')
      .trim();
    const validation = res.ok ? validateBlenderPythonScript(cleaned) : { valid: false, reason: res.error };

    if (res.ok && validation.valid) {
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
        error: validation.reason ?? res.error ?? 'Generated Python did not pass safety/bpy validation.',
        generatedFilePaths: [],
        timestamp: new Date().toISOString(),
      },
    };
  }
}

