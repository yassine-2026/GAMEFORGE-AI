using UnrealBuildTool;
using System.Collections.Generic;

public class GameForgeTest3DTarget : TargetRules
{
	public GameForgeTest3DTarget(TargetInfo Target) : base(Target)
	{
		Type = TargetType.Game;
		DefaultBuildSettings = BuildSettingsVersion.V5;
		IncludeOrderVersion = EngineIncludeOrderVersion.Unreal5_4;
		ExtraModuleNames.Add("GameForgeTest3D");
	}
}
