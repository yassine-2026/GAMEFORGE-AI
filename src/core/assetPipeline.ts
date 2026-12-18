import type { GameSpecification, GeneratedProjectFile } from './types';

export class AssetPipeline {
  generateAssetScripts(spec: GameSpecification): {
    files: GeneratedProjectFile[];
    limitations: string[];
  } {
    const files: GeneratedProjectFile[] = [];
    const limitations: string[] = [];

    const hasVehicles = spec.requiredSubsystems.includes('Vehicle');
    const isUrban = spec.environments.some((e) => e.biome.includes('Urban'));

    // 1. Real Blender bpy procedural urban/environment asset generator + FBX export
    files.push({
      relativePath: 'Assets/BlenderScripts/generate_environment_props.py',
      category: 'blender_py',
      system: 'Core',
      content: `"""
GAMEFORGE AI - Blender Headless Asset Generator (Environment)
Run with: blender --background --python generate_environment_props.py -- --out <export_dir>
"""
import os
import sys
import bpy

def clear_scene():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)

def create_pbr_material(name: str, base_color: tuple, roughness: float):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)
        bsdf.inputs["Roughness"].default_value = roughness
    return mat

def build_modular_building(export_dir: str):
    clear_scene()
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 0.0, 6.0))
    tower = bpy.context.active_object
    tower.name = "${isUrban ? 'SM_CityTowerBase' : 'SM_ForgeStructure'}"
    tower.scale = (8.0, 8.0, 12.0)

    concrete = create_pbr_material("M_ForgeConcrete", (0.28, 0.30, 0.34), 0.78)
    tower.data.materials.append(concrete)

    os.makedirs(export_dir, exist_ok=True)
    fbx_path = os.path.join(export_dir, f"{tower.name}.fbx")
    bpy.ops.export_scene.fbx(
        filepath=fbx_path,
        use_selection=True,
        apply_scale_options='FBX_SCALE_UNITS',
        axis_forward='-Z',
        axis_up='Y',
    )
    print(f"Exported Blender FBX: {fbx_path}")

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
GAMEFORGE AI - Blender Headless Asset Generator (Vehicle Chassis & Wheels)
Run with: blender --background --python generate_vehicle_chassis.py -- --out <export_dir>
"""
import os
import sys
import bpy

def clear_scene():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)

def build_sedan(export_dir: str):
    clear_scene()
    # Main chassis body
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 0.0, 0.75))
    chassis = bpy.context.active_object
    chassis.name = "SK_ForgeCitySedan"
    chassis.scale = (4.4, 1.9, 0.7)

    # Cabin upper shell
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(-0.2, 0.0, 1.35))
    cabin = bpy.context.active_object
    cabin.name = "CabinShell"
    cabin.scale = (2.2, 1.65, 0.55)

    # Join cabin into chassis
    bpy.ops.object.select_all(action='DESELECT')
    chassis.select_set(True)
    cabin.select_set(True)
    bpy.context.view_layer.objects.active = chassis
    bpy.ops.object.join()

    mat = bpy.data.materials.new(name="M_SedanPaint")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (0.08, 0.16, 0.34, 1.0)
        bsdf.inputs["Metallic"].default_value = 0.85
        bsdf.inputs["Roughness"].default_value = 0.22
    chassis.data.materials.append(mat)

    os.makedirs(export_dir, exist_ok=True)
    fbx_path = os.path.join(export_dir, "SK_ForgeCitySedan.fbx")
    bpy.ops.export_scene.fbx(
        filepath=fbx_path,
        use_selection=True,
        apply_scale_options='FBX_SCALE_UNITS',
        axis_forward='-Z',
        axis_up='Y',
    )
    print(f"Exported Vehicle FBX: {fbx_path}")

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

def build_nature_pack(export_dir: str):
    os.makedirs(export_dir, exist_ok=True)
    # Procedural Pine Tree
    clear_scene()
    bpy.ops.mesh.primitive_cylinder_add(radius=0.22, depth=3.2, location=(0, 0, 1.6))
    trunk = bpy.context.active_object
    trunk.name = "SM_ForgePineTree"
    trunk.data.materials.append(make_mat("M_Bark", (0.18, 0.11, 0.06), 0.9))

    bpy.ops.mesh.primitive_cone_add(radius1=1.6, radius2=0.05, depth=3.6, location=(0, 0, 4.2))
    foliage = bpy.context.active_object
    foliage.data.materials.append(make_mat("M_PineLeaves", (0.07, 0.24, 0.09), 0.85))

    bpy.ops.object.select_all(action='DESELECT')
    trunk.select_set(True)
    foliage.select_set(True)
    bpy.context.view_layer.objects.active = trunk
    bpy.ops.object.join()
    bpy.ops.export_scene.fbx(
        filepath=os.path.join(export_dir, "SM_ForgePineTree.fbx"),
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
    bpy.ops.export_scene.fbx(
        filepath=os.path.join(export_dir, "SM_ForgeBoulder.fbx"),
        use_selection=True,
        apply_scale_options='FBX_SCALE_UNITS',
    )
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

    // 2. UE5 Python FBX Importer script
    files.push({
      relativePath: 'Content/Python/import_blender_assets.py',
      category: 'ue_python',
      system: 'Core',
      content: `"""
GAMEFORGE AI - Unreal Engine 5 Asset Import Pipeline
Imports exported Blender FBX meshes into /Game/Meshes via unreal.AssetToolsHelpers.
"""
import os
import unreal

def import_fbx(fbx_path: str, destination_path: str):
    if not os.path.exists(fbx_path):
        unreal.log_warning(f"Missing FBX asset at {fbx_path}; skipping import.")
        return

    task = unreal.AssetImportTask()
    task.filename = fbx_path
    task.destination_path = destination_path
    task.automated = True
    task.save = True
    task.replace_existing = True
    unreal.AssetToolsHelpers.get_asset_tools().import_asset_tasks([task])
    unreal.log(f"Imported {fbx_path} -> {destination_path}")

if __name__ == "__main__":
    project_dir = unreal.Paths.project_dir()
    exports_dir = os.path.join(project_dir, "Assets", "Exports")
    if os.path.isdir(exports_dir):
        for fname in os.listdir(exports_dir):
            if fname.lower().endswith(".fbx"):
                import_fbx(os.path.join(exports_dir, fname), "/Game/Meshes")
`,
    });

    if (spec.audio.sfxEvents.length > 0) {
      limitations.push(
        `Audio assets (${spec.audio.sfxEvents.join(', ')}) require licensed .wav files or user-supplied recordings; no generative audio model is bundled locally.`,
      );
    }
    if (spec.characters.some((c) => c.role === 'player' || c.role === 'law_enforcement')) {
      limitations.push(
        'Skeletal animations and photorealistic rigged character meshes require Blender manual rigging or licensed UE5 Mannequin/MetaHuman assets; procedural primitive/chassis meshes are generated as playable stand-ins.',
      );
    }

    return { files, limitations };
  }
}
