"""
GAMEFORGE AI - GameForgeTest3D Level Builder
Creates /Game/Maps/TestArena3D with ground collision plane, 3D obstacles,
DirectionalLight, SkyAtmosphere, and PlayerStart.
Execute via UnrealEditor-Cmd.exe:
  UnrealEditor-Cmd.exe GameForgeTest3D.uproject -ExecutePythonScript="Content/Python/setup_test_level.py" -unattended -nopause -NullRHI
"""
import unreal

LEVEL_PATH = "/Game/Maps/TestArena3D"


def ensure_directory(path: str) -> None:
    if not unreal.EditorAssetLibrary.does_directory_exist(path):
        unreal.EditorAssetLibrary.make_directory(path)


def build_test_level() -> None:
    ensure_directory("/Game/Maps")
    level_sub = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
    actor_sub = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)

    if not level_sub.new_level(LEVEL_PATH):
        if unreal.EditorAssetLibrary.does_asset_exist(LEVEL_PATH):
            level_sub.load_level(LEVEL_PATH)

    cube_mesh = unreal.EditorAssetLibrary.load_asset("/Engine/BasicShapes/Cube.Cube")

    # Playable ground floor with collision
    floor = actor_sub.spawn_actor_from_class(
        unreal.StaticMeshActor,
        unreal.Vector(0.0, 0.0, -50.0),
        unreal.Rotator(0.0, 0.0, 0.0),
    )
    if floor and cube_mesh:
        floor.set_actor_label("TestGroundPlane")
        floor.static_mesh_component.set_static_mesh(cube_mesh)
        floor.set_actor_scale3d(unreal.Vector(80.0, 80.0, 1.0))

    # Perimeter 3D environment blocks
    offsets = [
        (800.0, 800.0, 150.0, 4.0, 4.0, 3.0),
        (-800.0, 800.0, 200.0, 3.0, 5.0, 4.0),
        (900.0, -700.0, 120.0, 5.0, 3.0, 2.4),
        (-750.0, -850.0, 180.0, 4.0, 4.0, 3.6),
    ]
    for idx, (x, y, z, sx, sy, sz) in enumerate(offsets):
        block = actor_sub.spawn_actor_from_class(
            unreal.StaticMeshActor,
            unreal.Vector(x, y, z),
            unreal.Rotator(0.0, 0.0, 0.0),
        )
        if block and cube_mesh:
            block.set_actor_label(f"TestObstacle_{idx}")
            block.static_mesh_component.set_static_mesh(cube_mesh)
            block.set_actor_scale3d(unreal.Vector(sx, sy, sz))

    # Lighting
    sun = actor_sub.spawn_actor_from_class(
        unreal.DirectionalLight,
        unreal.Vector(0.0, 0.0, 1000.0),
        unreal.Rotator(-42.0, 35.0, 0.0),
    )
    if sun:
        sun.set_actor_label("TestSunLight")

    sky = actor_sub.spawn_actor_from_class(
        unreal.SkyAtmosphere,
        unreal.Vector(0.0, 0.0, 0.0),
        unreal.Rotator(0.0, 0.0, 0.0),
    )
    if sky:
        sky.set_actor_label("TestSkyAtmosphere")

    # Player spawn
    start = actor_sub.spawn_actor_from_class(
        unreal.PlayerStart,
        unreal.Vector(0.0, 0.0, 140.0),
        unreal.Rotator(0.0, 0.0, 0.0),
    )
    if start:
        start.set_actor_label("TestPlayerStart")

    level_sub.save_current_level()
    unreal.log("GameForgeTest3D: TestArena3D level built and saved.")


if __name__ == "__main__":
    build_test_level()
