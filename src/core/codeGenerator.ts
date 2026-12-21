import { AIModelManager, matchOllamaModel } from './aiModelManager';
import type {
  AICallRecord,
  GameSpecification,
  GameSubsystemType,
  GeneratedProjectFile,
} from './types';

function apiMacro(projectName: string): string {
  return `${projectName.toUpperCase()}_API`;
}

function stripMarkdownCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/^```(?:cpp|c\+\+|h|hpp|c)?\s*\r?\n([\s\S]*?)\r?\n```\s*$/i);
  if (fenceMatch) {
    return fenceMatch[1].trim();
  }
  return trimmed
    .replace(/^```(?:cpp|c\+\+|h|hpp|c)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
}

function containsForbiddenStubMarkers(content: string): boolean {
  return (
    /\b(?:TODO|FIXME|PLACEHOLDER_STUB|NOT_IMPLEMENTED_STUB)\b/i.test(content) ||
    /\/\/\s*(?:\.\.\.|stub\b|placeholder\b|implement\s*me\b)/i.test(content)
  );
}

const VALID_UE5_SINGLE_HEADERS = new Set([
  'CoreMinimal.h',
  'Engine.h',
  'EngineMinimal.h',
  'EnhancedInputComponent.h',
  'EnhancedInputSubsystems.h',
  'InputActionValue.h',
  'InputMappingContext.h',
  'InputAction.h',
  'AIController.h',
  'NavigationSystem.h',
  'WheeledVehiclePawn.h',
  'ChaosWheeledVehicleMovementComponent.h',
  'ChaosVehicleMovementComponent.h',
  'FunctionalTest.h',
  'DrawDebugHelpers.h',
  'TimerManager.h',
  'NiagaraFunctionLibrary.h',
  'NiagaraComponent.h',
  'NiagaraSystem.h',
  'Landscape.h',
  'LandscapeProxy.h',
  'InstancedFoliageActor.h',
  'FoliageType.h',
]);

const VALID_UE5_INCLUDE_PREFIXES = new Set([
  'GameFramework',
  'Components',
  'Kismet',
  'Engine',
  'Materials',
  'Blueprint',
  'Animation',
  'Sound',
  'Particles',
  'PhysicsEngine',
  'PhysicalMaterials',
  'Perception',
  'BehaviorTree',
  'Tasks',
  'Navigation',
  'NavMesh',
  'EnvironmentQuery',
  'ChaosVehicles',
  'Niagara',
  'Landscape',
  'Foliage',
  'Rendering',
  'Widgets',
  'Modules',
  'Misc',
  'HAL',
  'Math',
  'Containers',
  'UObject',
  'Templates',
  'Internationalization',
  'Serialization',
  'Dom',
  'JsonUtilities',
  'AssetRegistry',
  'Audio',
  'Camera',
  'Styling',
  'Types',
  'Subsystems',
  'Net',
  'Slate',
  'SlateCore',
  'Input',
  'GenericPlatform',
  'Algo',
]);

function hasDanglingLocalIncludes(content: string, knownHeaders: Set<string>, mod: string): boolean {
  const localIncludes = [...content.matchAll(/^#include\s+"([^"]+)"/gm)].map((m) => m[1]);
  for (const inc of localIncludes) {
    if (!inc.endsWith('.h') || /[\s\\<>]/.test(inc)) {
      return true;
    }
    if (inc.endsWith('.generated.h')) continue;
    if (inc === `${mod}.h` || knownHeaders.has(inc)) continue;
    if (inc.includes('/')) {
      const topFolder = inc.split('/')[0];
      if (!VALID_UE5_INCLUDE_PREFIXES.has(topFolder)) {
        return true;
      }
      continue;
    }
    if (VALID_UE5_SINGLE_HEADERS.has(inc)) continue;
    // Reject hallucinated single-filename headers not in our module or standard UE5 header whitelist
    return true;
  }
  return false;
}

const MODULE_DETECTION_RULES: Array<{ moduleName: string; patterns: RegExp[] }> = [
  {
    moduleName: 'EnhancedInput',
    patterns: [/#include\s+"EnhancedInput/, /#include\s+"InputActionValue\.h"/, /\bUEnhancedInputComponent\b/],
  },
  {
    moduleName: 'ChaosVehicles',
    patterns: [/#include\s+"(?:WheeledVehiclePawn|ChaosWheeledVehicle|ChaosVehicle)/, /\bAWheeledVehiclePawn\b/, /\bUChaosWheeledVehicleMovementComponent\b/],
  },
  {
    moduleName: 'PhysicsCore',
    patterns: [/#include\s+"PhysicalMaterials\//, /#include\s+"ChaosWheeledVehicle/, /\bUPhysicalMaterial\b/],
  },
  {
    moduleName: 'Niagara',
    patterns: [/#include\s+"Niagara/, /\bUNiagaraFunctionLibrary\b/, /\bUNiagaraComponent\b/],
  },
  {
    moduleName: 'Json',
    patterns: [/#include\s+"(?:Dom\/JsonObject\.h|Serialization\/Json)/, /\bFJsonSerializer\b/, /\bFJsonObject\b/],
  },
  {
    moduleName: 'AIModule',
    patterns: [/#include\s+"(?:AIController\.h|Perception\/|BehaviorTree\/)/, /\bAAIController\b/, /\bUAIPerceptionComponent\b/],
  },
  {
    moduleName: 'NavigationSystem',
    patterns: [/#include\s+"(?:NavigationSystem\.h|NavMesh\/|NavAreas\/)/, /\bUNavigationSystemV1\b/],
  },
  {
    moduleName: 'UMG',
    patterns: [/#include\s+"(?:Blueprint\/UserWidget\.h|Components\/(?:Widget|TextBlock|Button|ProgressBar|CanvasPanel)\.h)"/, /\bUUserWidget\b/],
  },
  {
    moduleName: 'Landscape',
    patterns: [/#include\s+"Landscape(?:Proxy)?\.h"/, /\bALandscape\b/],
  },
  {
    moduleName: 'Foliage',
    patterns: [/#include\s+"(?:InstancedFoliageActor|FoliageType)\.h"/, /\bAInstancedFoliageActor\b/],
  },
];

export function inferRequiredUeModulesFromFiles(files: GeneratedProjectFile[]): string[] {
  const detected = new Set<string>();
  const cppCorpus = files
    .filter((f) => f.category === 'cpp_header' || f.category === 'cpp_source' || f.category === 'test')
    .map((f) => f.content)
    .join('\n');

  for (const rule of MODULE_DETECTION_RULES) {
    if (rule.patterns.some((re) => re.test(cppCorpus))) {
      detected.add(rule.moduleName);
    }
  }
  return Array.from(detected);
}

export function syncBuildCsDependencies(files: GeneratedProjectFile[]): GeneratedProjectFile[] {
  const required = inferRequiredUeModulesFromFiles(files);
  if (required.length === 0) return files;

  return files.map((file) => {
    if (file.category !== 'build_cs' || !file.relativePath.endsWith('.Build.cs')) {
      return file;
    }

    const blockRegex = /(PublicDependencyModuleNames\.AddRange\s*\(\s*new\s+string\[\]\s*\{)([\s\S]*?)(\}\s*\)\s*;)/m;
    const match = file.content.match(blockRegex);
    if (!match) {
      return file;
    }

    const existingBody = match[2];
    const existingModules = new Set(
      [...existingBody.matchAll(/"([A-Za-z0-9_]+)"/g)].map((m) => m[1]),
    );
    const missing = required.filter((modName) => !existingModules.has(modName));
    if (missing.length === 0) {
      return file;
    }

    const updatedEntries = [...Array.from(existingModules), ...missing]
      .map((m) => `"${m}"`)
      .join(',\n\t\t\t');
    const updatedContent = file.content.replace(
      blockRegex,
      `$1\n\t\t\t${updatedEntries}\n\t\t$3`,
    );
    return {
      ...file,
      content: updatedContent,
    };
  });
}

function validateGeneratedUeHeader(
  content: string,
  baseName: string,
  knownHeaders?: Set<string>,
  mod?: string,
): boolean {
  if (containsForbiddenStubMarkers(content)) return false;
  const open = (content.match(/\{/g) ?? []).length;
  const close = (content.match(/\}/g) ?? []).length;
  if (open !== close || open === 0) return false;
  if (!content.includes('#pragma once')) return false;
  if (!content.includes(`#include "${baseName}.generated.h"`)) return false;
  if (!/\b(UCLASS|USTRUCT|UENUM)\s*\(/.test(content)) return false;
  if (/\bUCLASS\s*\(/.test(content) && !content.includes('GENERATED_BODY()')) return false;
  if (knownHeaders && mod && hasDanglingLocalIncludes(content, knownHeaders, mod)) {
    return false;
  }
  const includes = [...content.matchAll(/^#include\s+"([^"]+)"/gm)].map((m) => m[1]);
  return includes[includes.length - 1] === `${baseName}.generated.h`;
}

function validateGeneratedUeCpp(
  content: string,
  headerName: string,
  knownHeaders?: Set<string>,
  mod?: string,
): boolean {
  if (containsForbiddenStubMarkers(content)) return false;
  const open = (content.match(/\{/g) ?? []).length;
  const close = (content.match(/\}/g) ?? []).length;
  if (open !== close || open === 0) return false;
  if (!content.includes(`#include "${headerName}"`)) return false;
  if (knownHeaders && mod && hasDanglingLocalIncludes(content, knownHeaders, mod)) {
    return false;
  }
  return true;
}

function sanitizeIdentifier(raw: string, fallback: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9_]/g, '');
  if (/^[A-Za-z][A-Za-z0-9_]{2,48}$/.test(cleaned)) {
    return cleaned;
  }
  return fallback;
}

export class CodeGenerationEngine {
  async generateSubsystemFiles(
    spec: GameSpecification,
    options?: {
      modelManager?: AIModelManager;
      coderModelTag?: string;
      enforceSequentialSwap?: boolean;
      signal?: AbortSignal;
    },
  ): Promise<{
    files: GeneratedProjectFile[];
    usedLocalModel: string | null;
    aiCalls: AICallRecord[];
    aiGenerationStatus: 'AI_GENERATED' | 'AI_GENERATION_BLOCKED' | 'FAILED';
  }> {
    if (options?.signal?.aborted) {
      const abortErr = new Error('Code generation aborted.');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    const files: GeneratedProjectFile[] = [];
    const aiCalls: AICallRecord[] = [];
    const mod = spec.projectName;
    const api = apiMacro(mod);
    const subsystems = new Set(spec.requiredSubsystems);

    // Core PlayerController & Character (always included when requested)
    if (subsystems.has('PlayerController')) {
      files.push(
        {
          relativePath: `Source/${mod}/Public/ForgePlayerController.h`,
          category: 'cpp_header',
          system: 'PlayerController',
          content: `#pragma once

#include "CoreMinimal.h"
#include "GameFramework/PlayerController.h"
#include "ForgePlayerController.generated.h"

class UForgeHUDWidget;
class UInputMappingContext;
class UInputAction;
struct FInputActionValue;

UCLASS()
class ${api} AForgePlayerController : public APlayerController
{
\tGENERATED_BODY()

public:
\tAForgePlayerController();

\tUFUNCTION(BlueprintCallable, Category = "GameForge|Input")
\tvoid TogglePauseMenu();

protected:
\tvirtual void BeginPlay() override;
\tvirtual void SetupInputComponent() override;

private:
\tvoid HandleMove(const FInputActionValue& Value);
\tvoid HandleLook(const FInputActionValue& Value);
\tvoid HandleInteract();

\tUPROPERTY(EditDefaultsOnly, Category = "GameForge|UI")
\tTSubclassOf<UForgeHUDWidget> HUDWidgetClass;

\tUPROPERTY()
\tTObjectPtr<UForgeHUDWidget> ActiveHUDWidget;

\tUPROPERTY(EditDefaultsOnly, Category = "GameForge|Input")
\tTObjectPtr<UInputMappingContext> DefaultMappingContext;

\tUPROPERTY(EditDefaultsOnly, Category = "GameForge|Input")
\tTObjectPtr<UInputAction> MoveAction;

\tUPROPERTY(EditDefaultsOnly, Category = "GameForge|Input")
\tTObjectPtr<UInputAction> LookAction;

\tUPROPERTY(EditDefaultsOnly, Category = "GameForge|Input")
\tTObjectPtr<UInputAction> InteractAction;
};
`,
        },
        {
          relativePath: `Source/${mod}/Private/ForgePlayerController.cpp`,
          category: 'cpp_source',
          system: 'PlayerController',
          content: `#include "ForgePlayerController.h"
#include "ForgeHUDWidget.h"
#include "ForgeCharacter.h"
#include "EnhancedInputComponent.h"
#include "EnhancedInputSubsystems.h"
#include "InputActionValue.h"
#include "Blueprint/UserWidget.h"
${subsystems.has('Interaction') ? '#include "ForgeInteractionComponent.h"\n' : ''}
AForgePlayerController::AForgePlayerController()
{
\tbShowMouseCursor = false;
\tbEnableClickEvents = false;
}

void AForgePlayerController::BeginPlay()
{
\tSuper::BeginPlay();

\tif (ULocalPlayer* LocalPlayer = GetLocalPlayer())
\t{
\t\tif (UEnhancedInputLocalPlayerSubsystem* InputSubsystem = LocalPlayer->GetSubsystem<UEnhancedInputLocalPlayerSubsystem>())
\t\t{
\t\t\tif (DefaultMappingContext)
\t\t\t{
\t\t\t\tInputSubsystem->AddMappingContext(DefaultMappingContext, 0);
\t\t\t}
\t\t}
\t}

\tif (IsLocalController() && HUDWidgetClass)
\t{
\t\tActiveHUDWidget = CreateWidget<UForgeHUDWidget>(this, HUDWidgetClass);
\t\tif (ActiveHUDWidget)
\t\t{
\t\t\tActiveHUDWidget->AddToViewport();
\t\t}
\t}
}

void AForgePlayerController::SetupInputComponent()
{
\tSuper::SetupInputComponent();

\tif (UEnhancedInputComponent* EnhancedInput = Cast<UEnhancedInputComponent>(InputComponent))
\t{
\t\tif (MoveAction)
\t\t{
\t\t\tEnhancedInput->BindAction(MoveAction, ETriggerEvent::Triggered, this, &AForgePlayerController::HandleMove);
\t\t}
\t\tif (LookAction)
\t\t{
\t\t\tEnhancedInput->BindAction(LookAction, ETriggerEvent::Triggered, this, &AForgePlayerController::HandleLook);
\t\t}
\t\tif (InteractAction)
\t\t{
\t\t\tEnhancedInput->BindAction(InteractAction, ETriggerEvent::Started, this, &AForgePlayerController::HandleInteract);
\t\t}
\t}
}

void AForgePlayerController::HandleMove(const FInputActionValue& Value)
{
\tconst FVector2D MovementVector = Value.Get<FVector2D>();
\tif (AForgeCharacter* ForgeChar = Cast<AForgeCharacter>(GetPawn()))
\t{
\t\tForgeChar->ApplyDirectionalMovement(MovementVector);
\t}
}

void AForgePlayerController::HandleLook(const FInputActionValue& Value)
{
\tconst FVector2D LookAxis = Value.Get<FVector2D>();
\tAddYawInput(LookAxis.X);
\tAddPitchInput(LookAxis.Y);
}

void AForgePlayerController::HandleInteract()
{
${
  subsystems.has('Interaction')
    ? `\tif (AForgeCharacter* ForgeChar = Cast<AForgeCharacter>(GetPawn()))
\t{
\t\tif (UForgeInteractionComponent* InteractComp = ForgeChar->FindComponentByClass<UForgeInteractionComponent>())
\t\t{
\t\t\tInteractComp->TriggerPrimaryInteraction();
\t\t}
\t}`
    : `\t// No separate interaction component requested`
}
}

void AForgePlayerController::TogglePauseMenu()
{
\tSetPause(!IsPaused());
\tbShowMouseCursor = IsPaused();
}
`,
        },
      );
    }

    if (subsystems.has('Character')) {
      files.push(
        {
          relativePath: `Source/${mod}/Public/ForgeCharacter.h`,
          category: 'cpp_header',
          system: 'Character',
          content: `#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Character.h"
#include "ForgeCharacter.generated.h"

class USpringArmComponent;
class UCameraComponent;
${subsystems.has('Interaction') ? 'class UForgeInteractionComponent;\n' : ''}${subsystems.has('Inventory') ? 'class UForgeInventoryComponent;\n' : ''}${subsystems.has('Combat') ? 'class UForgeCombatComponent;\n' : ''}
UCLASS()
class ${api} AForgeCharacter : public ACharacter
{
\tGENERATED_BODY()

public:
\tAForgeCharacter();

\tUFUNCTION(BlueprintCallable, Category = "GameForge|Movement")
\tvoid ApplyDirectionalMovement(const FVector2D& InputVector);

\tUFUNCTION(BlueprintPure, Category = "GameForge|Stats")
\tfloat GetHealthPercent() const;

\tUFUNCTION(BlueprintCallable, Category = "GameForge|Stats")
\tvoid ApplyHealthDelta(float Delta);

protected:
\tvirtual void BeginPlay() override;

\tUPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "GameForge|Camera")
\tTObjectPtr<USpringArmComponent> CameraBoom;

\tUPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "GameForge|Camera")
\tTObjectPtr<UCameraComponent> FollowCamera;
${
  subsystems.has('Interaction')
    ? `
\tUPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "GameForge|Interaction")
\tTObjectPtr<UForgeInteractionComponent> InteractionComponent;
`
    : ''
}${
  subsystems.has('Inventory')
    ? `
\tUPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "GameForge|Inventory")
\tTObjectPtr<UForgeInventoryComponent> InventoryComponent;
`
    : ''
}${
  subsystems.has('Combat')
    ? `
\tUPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "GameForge|Combat")
\tTObjectPtr<UForgeCombatComponent> CombatComponent;
`
    : ''
}
\tUPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "GameForge|Stats")
\tfloat MaxHealth = 100.0f;

\tUPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "GameForge|Stats")
\tfloat CurrentHealth = 100.0f;
};
`,
        },
        {
          relativePath: `Source/${mod}/Private/ForgeCharacter.cpp`,
          category: 'cpp_source',
          system: 'Character',
          content: `#include "ForgeCharacter.h"
#include "Camera/CameraComponent.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "GameFramework/SpringArmComponent.h"
${subsystems.has('Interaction') ? '#include "ForgeInteractionComponent.h"\n' : ''}${subsystems.has('Inventory') ? '#include "ForgeInventoryComponent.h"\n' : ''}${subsystems.has('Combat') ? '#include "ForgeCombatComponent.h"\n' : ''}
AForgeCharacter::AForgeCharacter()
{
\tPrimaryActorTick.bCanEverTick = false;

\tbUseControllerRotationPitch = false;
\tbUseControllerRotationYaw = ${spec.perspective === 'first_person' ? 'true' : 'false'};
\tbUseControllerRotationRoll = false;

\tGetCharacterMovement()->bOrientRotationToMovement = ${spec.perspective === 'first_person' ? 'false' : 'true'};
\tGetCharacterMovement()->RotationRate = FRotator(0.0f, 520.0f, 0.0f);
\tGetCharacterMovement()->MaxWalkSpeed = 520.0f;

\tCameraBoom = CreateDefaultSubobject<USpringArmComponent>(TEXT("CameraBoom"));
\tCameraBoom->SetupAttachment(RootComponent);
\tCameraBoom->TargetArmLength = ${spec.perspective === 'first_person' ? '0.0f' : spec.perspective === 'top_down' ? '900.0f' : '380.0f'};
\tCameraBoom->bUsePawnControlRotation = ${spec.perspective === 'top_down' ? 'false' : 'true'};
${spec.perspective === 'top_down' ? '\tCameraBoom->SetRelativeRotation(FRotator(-60.0f, 0.0f, 0.0f));\n' : ''}
\tFollowCamera = CreateDefaultSubobject<UCameraComponent>(TEXT("FollowCamera"));
\tFollowCamera->SetupAttachment(CameraBoom, USpringArmComponent::SocketName);
\tFollowCamera->bUsePawnControlRotation = false;
${
  subsystems.has('Interaction')
    ? '\tInteractionComponent = CreateDefaultSubobject<UForgeInteractionComponent>(TEXT("InteractionComponent"));\n'
    : ''
}${
  subsystems.has('Inventory')
    ? '\tInventoryComponent = CreateDefaultSubobject<UForgeInventoryComponent>(TEXT("InventoryComponent"));\n'
    : ''
}${
  subsystems.has('Combat')
    ? '\tCombatComponent = CreateDefaultSubobject<UForgeCombatComponent>(TEXT("CombatComponent"));\n'
    : ''
}}

void AForgeCharacter::BeginPlay()
{
\tSuper::BeginPlay();
\tCurrentHealth = MaxHealth;
}

void AForgeCharacter::ApplyDirectionalMovement(const FVector2D& InputVector)
{
\tif (!Controller || InputVector.IsNearlyZero())
\t{
\t\treturn;
\t}

\tconst FRotator ControlRot = Controller->GetControlRotation();
\tconst FRotator YawRot(0.0f, ControlRot.Yaw, 0.0f);
\tconst FVector ForwardDir = FRotationMatrix(YawRot).GetUnitAxis(EAxis::X);
\tconst FVector RightDir = FRotationMatrix(YawRot).GetUnitAxis(EAxis::Y);

\tAddMovementInput(ForwardDir, InputVector.Y);
\tAddMovementInput(RightDir, InputVector.X);
}

float AForgeCharacter::GetHealthPercent() const
{
\treturn MaxHealth > 0.0f ? FMath::Clamp(CurrentHealth / MaxHealth, 0.0f, 1.0f) : 0.0f;
}

void AForgeCharacter::ApplyHealthDelta(float Delta)
{
\tCurrentHealth = FMath::Clamp(CurrentHealth + Delta, 0.0f, MaxHealth);
}
`,
        },
      );
    }

    if (subsystems.has('Interaction')) {
      files.push(
        {
          relativePath: `Source/${mod}/Public/ForgeInteractionComponent.h`,
          category: 'cpp_header',
          system: 'Interaction',
          content: `#pragma once

#include "CoreMinimal.h"
#include "Components/ActorComponent.h"
#include "ForgeInteractionComponent.generated.h"

DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(FOnForgeInteractionSignature, AActor*, InteractedActor);

UCLASS(ClassGroup=(GameForge), meta=(BlueprintSpawnableComponent))
class ${api} UForgeInteractionComponent : public UActorComponent
{
\tGENERATED_BODY()

public:
\tUForgeInteractionComponent();

\tUFUNCTION(BlueprintCallable, Category = "GameForge|Interaction")
\tbool TriggerPrimaryInteraction();

\tUPROPERTY(BlueprintAssignable, Category = "GameForge|Interaction")
\tFOnForgeInteractionSignature OnInteracted;

\tUPROPERTY(EditDefaultsOnly, Category = "GameForge|Interaction")
\tfloat TraceDistance = 320.0f;
};
`,
        },
        {
          relativePath: `Source/${mod}/Private/ForgeInteractionComponent.cpp`,
          category: 'cpp_source',
          system: 'Interaction',
          content: `#include "ForgeInteractionComponent.h"
#include "Engine/World.h"
#include "GameFramework/Actor.h"
${subsystems.has('Vehicle') ? '#include "ForgeVehiclePawn.h"\n#include "GameFramework/Pawn.h"\n#include "GameFramework/Controller.h"\n' : ''}
UForgeInteractionComponent::UForgeInteractionComponent()
{
\tPrimaryComponentTick.bCanEverTick = false;
}

bool UForgeInteractionComponent::TriggerPrimaryInteraction()
{
\tAActor* OwnerActor = GetOwner();
\tif (!OwnerActor || !GetWorld())
\t{
\t\treturn false;
\t}

\tconst FVector Start = OwnerActor->GetActorLocation();
\tconst FVector End = Start + (OwnerActor->GetActorForwardVector() * TraceDistance);

\tFHitResult Hit;
\tFCollisionQueryParams Params;
\tParams.AddIgnoredActor(OwnerActor);

\tif (GetWorld()->LineTraceSingleByChannel(Hit, Start, End, ECC_Visibility, Params) && Hit.GetActor())
\t{
\t\tOnInteracted.Broadcast(Hit.GetActor());
${
  subsystems.has('Vehicle')
    ? `\t\tif (AForgeVehiclePawn* Vehicle = Cast<AForgeVehiclePawn>(Hit.GetActor()))
\t\t{
\t\t\tif (APawn* OwnerPawn = Cast<APawn>(OwnerActor))
\t\t\t{
\t\t\t\tif (AController* PC = OwnerPawn->GetController())
\t\t\t\t{
\t\t\t\t\tVehicle->EnterVehicle(PC, OwnerPawn);
\t\t\t\t\treturn true;
\t\t\t\t}
\t\t\t}
\t\t}`
    : ''
}
\t\treturn true;
\t}
\treturn false;
}
`,
        },
      );
    }

    if (subsystems.has('Vehicle')) {
      files.push(
        {
          relativePath: `Source/${mod}/Public/ForgeVehiclePawn.h`,
          category: 'cpp_header',
          system: 'Vehicle',
          content: `#pragma once

#include "CoreMinimal.h"
#include "WheeledVehiclePawn.h"
#include "ForgeVehiclePawn.generated.h"

class USpringArmComponent;
class UCameraComponent;
class UNiagaraComponent;
class UAudioComponent;
class UChaosWheeledVehicleMovementComponent;
class AController;

UCLASS()
class ${api} AForgeVehiclePawn : public AWheeledVehiclePawn
{
\tGENERATED_BODY()

public:
\tAForgeVehiclePawn();

\tvirtual void Tick(float DeltaTime) override;
\tvirtual void SetupPlayerInputComponent(UInputComponent* PlayerInputComponent) override;

\tUFUNCTION(BlueprintCallable, Category = "GameForge|Vehicle")
\tvoid ApplyThrottle(float Value);

\tUFUNCTION(BlueprintCallable, Category = "GameForge|Vehicle")
\tvoid ApplyBrake(float Value);

\tUFUNCTION(BlueprintCallable, Category = "GameForge|Vehicle")
\tvoid ApplySteering(float Value);

\tUFUNCTION(BlueprintCallable, Category = "GameForge|Vehicle")
\tvoid SetHandbrakePressed(bool bPressed);

\tUFUNCTION(BlueprintCallable, Category = "GameForge|Camera")
\tvoid ToggleVehicleCamera();

\tUFUNCTION(BlueprintCallable, Category = "GameForge|Vehicle")
\tvoid EnterVehicle(AController* DriverController, APawn* PreviousPawn);

\tUFUNCTION(BlueprintCallable, Category = "GameForge|Vehicle")
\tvoid ExitVehicle();

\tUFUNCTION(BlueprintCallable, Category = "GameForge|Vehicle")
\tvoid LoadVehicleTuningFromConfig();

\tUFUNCTION(BlueprintPure, Category = "GameForge|Vehicle")
\tfloat GetSpeedKmh() const;

\tUFUNCTION(BlueprintPure, Category = "GameForge|Vehicle")
\tfloat GetSpeedMph() const;

\tUFUNCTION(BlueprintPure, Category = "GameForge|Vehicle")
\tfloat GetCurrentRpm() const { return EstimatedRpm; }

\tUFUNCTION(BlueprintPure, Category = "GameForge|Vehicle")
\tint32 GetCurrentGear() const { return EstimatedGear; }

\tUFUNCTION(BlueprintPure, Category = "GameForge|Vehicle")
\tfloat GetDriftScore() const { return DriftScore; }

protected:
\tvirtual void BeginPlay() override;

\tUPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "GameForge|Camera")
\tTObjectPtr<USpringArmComponent> VehicleSpringArm;

\tUPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "GameForge|Camera")
\tTObjectPtr<UCameraComponent> VehicleCamera;

\tUPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "GameForge|Camera")
\tTObjectPtr<UCameraComponent> HoodCamera;

\tUPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "GameForge|VFX")
\tTObjectPtr<UNiagaraComponent> DriftSmokeNiagara;

\tUPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "GameForge|Audio")
\tTObjectPtr<UAudioComponent> EngineAudioComponent;

\tUPROPERTY()
\tTObjectPtr<APawn> StoredDriverPawn;

\tUPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GameForge|Tuning")
\tfloat BaseCameraFov = 85.0f;

\tUPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GameForge|Tuning")
\tfloat MaxSpeedCameraFov = 105.0f;

\tUPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GameForge|Tuning")
\tfloat FovScaleMaxSpeedKmh = 280.0f;

\tUPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GameForge|Tuning")
\tfloat MaxTorqueNm = 780.0f;

\tUPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GameForge|Tuning")
\tfloat MaxEngineRpm = 8400.0f;

\tUPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GameForge|Tuning")
\tfloat IdleEngineRpm = 1000.0f;

\tUPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GameForge|Tuning")
\tfloat DownforceFactor = 1.8f;

private:
\tvoid OnHandbrakePressed();
\tvoid OnHandbrakeReleased();
\tbool bUsingHoodCamera = false;
\tbool bHandbrakeActive = false;
\tfloat EstimatedRpm = 1000.0f;
\tint32 EstimatedGear = 1;
\tfloat DriftScore = 0.0f;
};
`,
        },
        {
          relativePath: `Source/${mod}/Private/ForgeVehiclePawn.cpp`,
          category: 'cpp_source',
          system: 'Vehicle',
          content: `#include "ForgeVehiclePawn.h"
#include "Camera/CameraComponent.h"
#include "ChaosWheeledVehicleMovementComponent.h"
#include "Components/AudioComponent.h"
#include "Components/InputComponent.h"
#include "Dom/JsonObject.h"
#include "GameFramework/Controller.h"
#include "GameFramework/SpringArmComponent.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "NiagaraComponent.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"

AForgeVehiclePawn::AForgeVehiclePawn()
{
\tPrimaryActorTick.bCanEverTick = true;

\tVehicleSpringArm = CreateDefaultSubobject<USpringArmComponent>(TEXT("VehicleSpringArm"));
\tVehicleSpringArm->SetupAttachment(RootComponent);
\tVehicleSpringArm->TargetArmLength = 610.0f;
\tVehicleSpringArm->SocketOffset = FVector(0.0f, 0.0f, 175.0f);
\tVehicleSpringArm->bEnableCameraLag = true;
\tVehicleSpringArm->CameraLagSpeed = 7.5f;
\tVehicleSpringArm->bEnableCameraRotationLag = true;
\tVehicleSpringArm->CameraRotationLagSpeed = 8.0f;
\tVehicleSpringArm->bUsePawnControlRotation = true;

\tVehicleCamera = CreateDefaultSubobject<UCameraComponent>(TEXT("VehicleCamera"));
\tVehicleCamera->SetupAttachment(VehicleSpringArm);
\tVehicleCamera->FieldOfView = BaseCameraFov;
\tVehicleCamera->bAutoActivate = true;

\tHoodCamera = CreateDefaultSubobject<UCameraComponent>(TEXT("HoodCamera"));
\tHoodCamera->SetupAttachment(RootComponent);
\tHoodCamera->SetRelativeLocation(FVector(120.0f, 0.0f, 115.0f));
\tHoodCamera->FieldOfView = 92.0f;
\tHoodCamera->bAutoActivate = false;

\tDriftSmokeNiagara = CreateDefaultSubobject<UNiagaraComponent>(TEXT("DriftSmokeNiagara"));
\tDriftSmokeNiagara->SetupAttachment(RootComponent);
\tDriftSmokeNiagara->SetRelativeLocation(FVector(-140.0f, 0.0f, 20.0f));
\tDriftSmokeNiagara->bAutoActivate = false;

\tEngineAudioComponent = CreateDefaultSubobject<UAudioComponent>(TEXT("EngineAudioComponent"));
\tEngineAudioComponent->SetupAttachment(RootComponent);
\tEngineAudioComponent->bAutoActivate = false;
}

void AForgeVehiclePawn::BeginPlay()
{
\tSuper::BeginPlay();
\tLoadVehicleTuningFromConfig();
\tif (UChaosWheeledVehicleMovementComponent* Movement = Cast<UChaosWheeledVehicleMovementComponent>(GetVehicleMovementComponent()))
\t{
\t\tMovement->bReverseAsBrake = true;
\t}
}

void AForgeVehiclePawn::LoadVehicleTuningFromConfig()
{
\tconst FString ConfigPath = FPaths::Combine(FPaths::ProjectConfigDir(), TEXT("VehicleTuning.json"));
\tFString JsonText;
\tif (!FFileHelper::LoadFileToString(JsonText, *ConfigPath))
\t{
\t\treturn;
\t}

\tTSharedPtr<FJsonObject> Root;
\tconst TSharedRef<TJsonReader<>> Reader = TJsonReaderFactory<>::Create(JsonText);
\tif (!FJsonSerializer::Deserialize(Reader, Root) || !Root.IsValid())
\t{
\t\treturn;
\t}

\tdouble ParsedVal = 0.0;
\tif (Root->TryGetNumberField(TEXT("maxTorqueNm"), ParsedVal))
\t{
\t\tMaxTorqueNm = static_cast<float>(ParsedVal);
\t}
\tif (Root->TryGetNumberField(TEXT("maxRpm"), ParsedVal))
\t{
\t\tMaxEngineRpm = static_cast<float>(ParsedVal);
\t}
\tif (Root->TryGetNumberField(TEXT("idleRpm"), ParsedVal))
\t{
\t\tIdleEngineRpm = static_cast<float>(ParsedVal);
\t}
\tif (Root->TryGetNumberField(TEXT("downforceFactor"), ParsedVal))
\t{
\t\tDownforceFactor = static_cast<float>(ParsedVal);
\t}
\tif (Root->TryGetNumberField(TEXT("baseFovDeg"), ParsedVal))
\t{
\t\tBaseCameraFov = static_cast<float>(ParsedVal);
\t}
\tif (Root->TryGetNumberField(TEXT("maxSpeedFovDeg"), ParsedVal))
\t{
\t\tMaxSpeedCameraFov = static_cast<float>(ParsedVal);
\t}
\tif (Root->TryGetNumberField(TEXT("fovScaleMaxSpeedKmh"), ParsedVal))
\t{
\t\tFovScaleMaxSpeedKmh = FMath::Max(60.0f, static_cast<float>(ParsedVal));
\t}

\tif (UChaosWheeledVehicleMovementComponent* Movement = Cast<UChaosWheeledVehicleMovementComponent>(GetVehicleMovementComponent()))
\t{
\t\tMovement->EngineSetup.MaxTorque = MaxTorqueNm;
\t\tMovement->EngineSetup.MaxRPM = MaxEngineRpm;
\t\tMovement->EngineSetup.EngineIdleRPM = IdleEngineRpm;
\t\tif (Root->TryGetNumberField(TEXT("dragCoefficient"), ParsedVal))
\t\t{
\t\t\tMovement->DragCoefficient = static_cast<float>(ParsedVal);
\t\t}
\t\tif (Root->TryGetNumberField(TEXT("finalDriveRatio"), ParsedVal))
\t\t{
\t\t\tMovement->TransmissionSetup.FinalRatio = static_cast<float>(ParsedVal);
\t\t}
\t\tconst TArray<TSharedPtr<FJsonValue>>* GearArray = nullptr;
\t\tif (Root->TryGetArrayField(TEXT("gearRatios"), GearArray) && GearArray->Num() > 0)
\t\t{
\t\t\tMovement->TransmissionSetup.ForwardGearRatios.Empty();
\t\t\tfor (const TSharedPtr<FJsonValue>& Entry : *GearArray)
\t\t\t{
\t\t\t\tMovement->TransmissionSetup.ForwardGearRatios.Add(static_cast<float>(Entry->AsNumber()));
\t\t\t}
\t\t}
\t\tMovement->DownforceCoefficient = DownforceFactor;
\t}
}

void AForgeVehiclePawn::Tick(float DeltaTime)
{
\tSuper::Tick(DeltaTime);

\tconst float SpeedKmh = GetSpeedKmh();
\tconst float SpeedNorm = FMath::Clamp(SpeedKmh / FMath::Max(60.0f, FovScaleMaxSpeedKmh), 0.0f, 1.0f);

\t// Dynamic Speed FOV scaling for Forza-style velocity sensation
\tif (VehicleCamera)
\t{
\t\tconst float TargetFov = FMath::Lerp(BaseCameraFov, MaxSpeedCameraFov, SpeedNorm);
\t\tVehicleCamera->SetFieldOfView(FMath::FInterpTo(VehicleCamera->FieldOfView, TargetFov, DeltaTime, 6.0f));
\t}

\t// Telemetry estimation & Chaos engine RPM sync
\tif (UChaosWheeledVehicleMovementComponent* Movement = Cast<UChaosWheeledVehicleMovementComponent>(GetVehicleMovementComponent()))
\t{
\t\tEstimatedGear = FMath::Max(1, Movement->GetCurrentGear());
\t\tEstimatedRpm = FMath::Max(IdleEngineRpm, Movement->GetEngineRotationSpeed());
\t}
\telse
\t{
\t\tEstimatedGear = FMath::Clamp(1 + FMath::FloorToInt(SpeedKmh / 48.0f), 1, 7);
\t\tEstimatedRpm = FMath::Lerp(IdleEngineRpm, MaxEngineRpm, SpeedNorm);
\t}

\tif (EngineAudioComponent)
\t{
\t\tEngineAudioComponent->SetFloatParameter(TEXT("RPM"), EstimatedRpm);
\t}

\t// Lateral drift detection & Niagara tire smoke hook
\tconst FVector Vel = GetVelocity();
\tconst float SpeedSq = Vel.SizeSquared2D();
\tbool bDrifting = false;
\tif (SpeedSq > 160000.0f)
\t{
\t\tconst FVector Forward = GetActorForwardVector().GetSafeNormal2D();
\t\tconst FVector VelDir = Vel.GetSafeNormal2D();
\t\tconst float LateralDot = FMath::Abs(FVector::CrossProduct(Forward, VelDir).Z);
\t\tbDrifting = bHandbrakeActive || LateralDot > 0.24f;
\t\tif (bDrifting)
\t\t{
\t\t\tDriftScore += (LateralDot * SpeedKmh) * DeltaTime;
\t\t}
\t}

\tif (DriftSmokeNiagara)
\t{
\t\tif (bDrifting && !DriftSmokeNiagara->IsActive())
\t\t{
\t\t\tDriftSmokeNiagara->Activate(true);
\t\t}
\t\telse if (!bDrifting && DriftSmokeNiagara->IsActive())
\t\t{
\t\t\tDriftSmokeNiagara->Deactivate();
\t\t}
\t}
}

void AForgeVehiclePawn::SetupPlayerInputComponent(UInputComponent* PlayerInputComponent)
{
\tSuper::SetupPlayerInputComponent(PlayerInputComponent);
\tif (!PlayerInputComponent)
\t{
\t\treturn;
\t}

\tPlayerInputComponent->BindAxis("Throttle", this, &AForgeVehiclePawn::ApplyThrottle);
\tPlayerInputComponent->BindAxis("Brake", this, &AForgeVehiclePawn::ApplyBrake);
\tPlayerInputComponent->BindAxis("Steer", this, &AForgeVehiclePawn::ApplySteering);
\tPlayerInputComponent->BindAction("Handbrake", IE_Pressed, this, &AForgeVehiclePawn::OnHandbrakePressed);
\tPlayerInputComponent->BindAction("Handbrake", IE_Released, this, &AForgeVehiclePawn::OnHandbrakeReleased);
\tPlayerInputComponent->BindAction("SwitchCamera", IE_Pressed, this, &AForgeVehiclePawn::ToggleVehicleCamera);
}

void AForgeVehiclePawn::ApplyThrottle(float Value)
{
\tif (UChaosWheeledVehicleMovementComponent* Movement = Cast<UChaosWheeledVehicleMovementComponent>(GetVehicleMovementComponent()))
\t{
\t\tMovement->SetThrottleInput(FMath::Clamp(Value, 0.0f, 1.0f));
\t}
}

void AForgeVehiclePawn::ApplyBrake(float Value)
{
\tif (UChaosWheeledVehicleMovementComponent* Movement = Cast<UChaosWheeledVehicleMovementComponent>(GetVehicleMovementComponent()))
\t{
\t\tMovement->SetBrakeInput(FMath::Clamp(Value, 0.0f, 1.0f));
\t}
}

void AForgeVehiclePawn::ApplySteering(float Value)
{
\tif (UChaosWheeledVehicleMovementComponent* Movement = Cast<UChaosWheeledVehicleMovementComponent>(GetVehicleMovementComponent()))
\t{
\t\tMovement->SetSteeringInput(FMath::Clamp(Value, -1.0f, 1.0f));
\t}
}

void AForgeVehiclePawn::SetHandbrakePressed(bool bPressed)
{
\tbHandbrakeActive = bPressed;
\tif (UChaosWheeledVehicleMovementComponent* Movement = Cast<UChaosWheeledVehicleMovementComponent>(GetVehicleMovementComponent()))
\t{
\t\tMovement->SetHandbrakeInput(bPressed);
\t}
}

void AForgeVehiclePawn::OnHandbrakePressed()
{
\tSetHandbrakePressed(true);
}

void AForgeVehiclePawn::OnHandbrakeReleased()
{
\tSetHandbrakePressed(false);
}

void AForgeVehiclePawn::ToggleVehicleCamera()
{
\tbUsingHoodCamera = !bUsingHoodCamera;
\tif (VehicleCamera && HoodCamera)
\t{
\t\tVehicleCamera->SetActive(!bUsingHoodCamera);
\t\tHoodCamera->SetActive(bUsingHoodCamera);
\t}
}

void AForgeVehiclePawn::EnterVehicle(AController* DriverController, APawn* PreviousPawn)
{
\tif (!DriverController || !PreviousPawn)
\t{
\t\treturn;
\t}

\tStoredDriverPawn = PreviousPawn;
\tPreviousPawn->SetActorHiddenInGame(true);
\tPreviousPawn->SetActorEnableCollision(false);
\tDriverController->Possess(this);
}

void AForgeVehiclePawn::ExitVehicle()
{
\tif (!Controller || !StoredDriverPawn)
\t{
\t\treturn;
\t}

\tAController* CurrentController = Controller;
\tconst FVector ExitLocation = GetActorLocation() + (GetActorRightVector() * 260.0f) + FVector(0.0f, 0.0f, 60.0f);
\tStoredDriverPawn->SetActorLocation(ExitLocation);
\tStoredDriverPawn->SetActorHiddenInGame(false);
\tStoredDriverPawn->SetActorEnableCollision(true);
\tCurrentController->Possess(StoredDriverPawn);
\tStoredDriverPawn = nullptr;
}

float AForgeVehiclePawn::GetSpeedKmh() const
{
\treturn GetVelocity().Size() * 0.036f;
}

float AForgeVehiclePawn::GetSpeedMph() const
{
\treturn GetSpeedKmh() * 0.621371f;
}
`,
        },
      );
    }

    if (subsystems.has('RaceSystem')) {
      files.push(
        {
          relativePath: `Source/${mod}/Public/ForgeRaceCheckpoint.h`,
          category: 'cpp_header',
          system: 'RaceSystem',
          content: `#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "ForgeRaceCheckpoint.generated.h"

class UBoxComponent;
class AForgeRaceManager;

UCLASS()
class ${api} AForgeRaceCheckpoint : public AActor
{
\tGENERATED_BODY()

public:
\tAForgeRaceCheckpoint();

\tUPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GameForge|Race")
\tint32 CheckpointIndex = 0;

\tUPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GameForge|Race")
\tbool bIsStartFinishGate = false;

\tUPROPERTY(EditInstanceOnly, BlueprintReadWrite, Category = "GameForge|Race")
\tTObjectPtr<AForgeRaceManager> LinkedRaceManager;

protected:
\tvirtual void BeginPlay() override;

\tUPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "GameForge|Race")
\tTObjectPtr<UBoxComponent> TriggerBox;

private:
\tUFUNCTION()
\tvoid HandleCheckpointOverlap(
\t\tUPrimitiveComponent* OverlappedComp,
\t\tAActor* OtherActor,
\t\tUPrimitiveComponent* OtherComp,
\t\tint32 OtherBodyIndex,
\t\tbool bFromSweep,
\t\tconst FHitResult& SweepResult);
};
`,
        },
        {
          relativePath: `Source/${mod}/Private/ForgeRaceCheckpoint.cpp`,
          category: 'cpp_source',
          system: 'RaceSystem',
          content: `#include "ForgeRaceCheckpoint.h"
#include "ForgeRaceManager.h"
#include "Components/BoxComponent.h"
#include "GameFramework/Pawn.h"
#include "Kismet/GameplayStatics.h"

AForgeRaceCheckpoint::AForgeRaceCheckpoint()
{
\tPrimaryActorTick.bCanEverTick = false;

\tTriggerBox = CreateDefaultSubobject<UBoxComponent>(TEXT("TriggerBox"));
\tTriggerBox->SetBoxExtent(FVector(250.0f, 750.0f, 300.0f));
\tTriggerBox->SetCollisionProfileName(TEXT("Trigger"));
\tRootComponent = TriggerBox;
}

void AForgeRaceCheckpoint::BeginPlay()
{
\tSuper::BeginPlay();
\tif (TriggerBox)
\t{
\t\tTriggerBox->OnComponentBeginOverlap.AddDynamic(this, &AForgeRaceCheckpoint::HandleCheckpointOverlap);
\t}
\tif (!LinkedRaceManager && GetWorld())
\t{
\t\tLinkedRaceManager = Cast<AForgeRaceManager>(UGameplayStatics::GetActorOfClass(GetWorld(), AForgeRaceManager::StaticClass()));
\t}
}

void AForgeRaceCheckpoint::HandleCheckpointOverlap(
\tUPrimitiveComponent* OverlappedComp,
\tAActor* OtherActor,
\tUPrimitiveComponent* OtherComp,
\tint32 OtherBodyIndex,
\tbool bFromSweep,
\tconst FHitResult& SweepResult)
{
\tAPawn* OverlappingPawn = Cast<APawn>(OtherActor);
\tif (!OverlappingPawn || !OverlappingPawn->IsPlayerControlled())
\t{
\t\treturn;
\t}
\tif (LinkedRaceManager)
\t{
\t\tLinkedRaceManager->NotifyCheckpointReached(CheckpointIndex, bIsStartFinishGate);
\t}
}
`,
        },
        {
          relativePath: `Source/${mod}/Public/ForgeRaceManager.h`,
          category: 'cpp_header',
          system: 'RaceSystem',
          content: `#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "ForgeRaceManager.generated.h"

DECLARE_DYNAMIC_MULTICAST_DELEGATE_TwoParams(FOnRaceCheckpointSignature, int32, CheckpointIndex, int32, CurrentLap);
DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(FOnRaceFinishedSignature, float, TotalTimeSeconds);

UCLASS()
class ${api} AForgeRaceManager : public AActor
{
\tGENERATED_BODY()

public:
\tAForgeRaceManager();
\tvirtual void Tick(float DeltaTime) override;

\tUFUNCTION(BlueprintCallable, Category = "GameForge|Race")
\tvoid StartRace();

\tUFUNCTION(BlueprintCallable, Category = "GameForge|Race")
\tbool NotifyCheckpointReached(int32 CheckpointIndex, bool bIsStartFinishGate);

\tUFUNCTION(BlueprintPure, Category = "GameForge|Race")
\tint32 GetCurrentLap() const { return CurrentLap; }

\tUFUNCTION(BlueprintPure, Category = "GameForge|Race")
\tint32 GetTotalLaps() const { return TotalLaps; }

\tUFUNCTION(BlueprintPure, Category = "GameForge|Race")
\tfloat GetElapsedRaceTime() const { return ElapsedRaceTime; }

\tUFUNCTION(BlueprintPure, Category = "GameForge|Race")
\tint32 GetNextCheckpointIndex() const { return ExpectedCheckpointIndex; }

\tUFUNCTION(BlueprintPure, Category = "GameForge|Race")
\tbool IsRaceFinished() const { return bRaceFinished; }

\tUPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GameForge|Race")
\tint32 TotalCheckpoints = 6;

\tUPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GameForge|Race")
\tint32 TotalLaps = 3;

\tUPROPERTY(BlueprintAssignable, Category = "GameForge|Race")
\tFOnRaceCheckpointSignature OnCheckpointReached;

\tUPROPERTY(BlueprintAssignable, Category = "GameForge|Race")
\tFOnRaceFinishedSignature OnRaceFinished;

protected:
\tvirtual void BeginPlay() override;

private:
\tbool bRaceStarted = false;
\tbool bRaceFinished = false;
\tint32 CurrentLap = 1;
\tint32 ExpectedCheckpointIndex = 0;
\tint32 CheckpointsPassedThisLap = 0;
\tfloat ElapsedRaceTime = 0.0f;
};
`,
        },
        {
          relativePath: `Source/${mod}/Private/ForgeRaceManager.cpp`,
          category: 'cpp_source',
          system: 'RaceSystem',
          content: `#include "ForgeRaceManager.h"

AForgeRaceManager::AForgeRaceManager()
{
\tPrimaryActorTick.bCanEverTick = true;
}

void AForgeRaceManager::BeginPlay()
{
\tSuper::BeginPlay();
\tStartRace();
}

void AForgeRaceManager::StartRace()
{
\tbRaceStarted = true;
\tbRaceFinished = false;
\tCurrentLap = 1;
\tExpectedCheckpointIndex = 0;
\tCheckpointsPassedThisLap = 0;
\tElapsedRaceTime = 0.0f;
}

void AForgeRaceManager::Tick(float DeltaTime)
{
\tSuper::Tick(DeltaTime);
\tif (bRaceStarted && !bRaceFinished)
\t{
\t\tElapsedRaceTime += DeltaTime;
\t}
}

bool AForgeRaceManager::NotifyCheckpointReached(int32 CheckpointIndex, bool bIsStartFinishGate)
{
\tif (!bRaceStarted || bRaceFinished)
\t{
\t\treturn false;
\t}

\tif (CheckpointIndex != ExpectedCheckpointIndex)
\t{
\t\treturn false;
\t}

\tCheckpointsPassedThisLap += 1;
\tExpectedCheckpointIndex = (ExpectedCheckpointIndex + 1) % FMath::Max(1, TotalCheckpoints);
\tOnCheckpointReached.Broadcast(CheckpointIndex, CurrentLap);

\tif (bIsStartFinishGate && CheckpointsPassedThisLap >= TotalCheckpoints)
\t{
\t\tCheckpointsPassedThisLap = 0;
\t\tif (CurrentLap >= TotalLaps)
\t\t{
\t\t\tbRaceFinished = true;
\t\t\tOnRaceFinished.Broadcast(ElapsedRaceTime);
\t\t}
\t\telse
\t\t{
\t\t\tCurrentLap += 1;
\t\t}
\t}
\treturn true;
}
`,
        },
        {
          relativePath: `Source/${mod}/Public/ForgeTrackSpline.h`,
          category: 'cpp_header',
          system: 'RaceSystem',
          content: `#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "ForgeTrackSpline.generated.h"

class USplineComponent;
class USplineMeshComponent;
class UStaticMesh;

UCLASS()
class ${api} AForgeTrackSpline : public AActor
{
\tGENERATED_BODY()

public:
\tAForgeTrackSpline();

\tvirtual void OnConstruction(const FTransform& Transform) override;

\tUFUNCTION(BlueprintCallable, Category = "GameForge|Track")
\tvoid LoadTrackSpecFromConfig();

\tUFUNCTION(BlueprintCallable, Category = "GameForge|Track")
\tvoid RebuildTrackCircuit();

\tUFUNCTION(BlueprintPure, Category = "GameForge|Track")
\tint32 GetPointCount() const;

\tUFUNCTION(BlueprintPure, Category = "GameForge|Track")
\tfloat GetTrackLengthMeters() const;

protected:
\tvirtual void BeginPlay() override;

\tUPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "GameForge|Track")
\tTObjectPtr<USplineComponent> TrackSpline;

\tUPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GameForge|Track")
\tTObjectPtr<UStaticMesh> RoadSegmentMesh;

\tUPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GameForge|Track")
\tfloat RoadWidthCm = 1400.0f;

\tUPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GameForge|Track")
\tbool bClosedLoop = true;

private:
\tUPROPERTY()
\tTArray<TObjectPtr<USplineMeshComponent>> SpawnedSplineSegments;
};
`,
        },
        {
          relativePath: `Source/${mod}/Private/ForgeTrackSpline.cpp`,
          category: 'cpp_source',
          system: 'RaceSystem',
          content: `#include "ForgeTrackSpline.h"
#include "Components/SplineComponent.h"
#include "Components/SplineMeshComponent.h"
#include "Dom/JsonObject.h"
#include "Engine/StaticMesh.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"

AForgeTrackSpline::AForgeTrackSpline()
{
\tPrimaryActorTick.bCanEverTick = false;

\tTrackSpline = CreateDefaultSubobject<USplineComponent>(TEXT("TrackSpline"));
\tRootComponent = TrackSpline;
\tTrackSpline->SetClosedLoop(true);

\tstatic ConstructorHelpers::FObjectFinder<UStaticMesh> DefaultCube(TEXT("/Engine/BasicShapes/Cube.Cube"));
\tif (DefaultCube.Succeeded())
\t{
\t\tRoadSegmentMesh = DefaultCube.Object;
\t}
}

void AForgeTrackSpline::OnConstruction(const FTransform& Transform)
{
\tSuper::OnConstruction(Transform);
\tLoadTrackSpecFromConfig();
\tRebuildTrackCircuit();
}

void AForgeTrackSpline::BeginPlay()
{
\tSuper::BeginPlay();
\tif (SpawnedSplineSegments.Num() == 0)
\t{
\t\tLoadTrackSpecFromConfig();
\t\tRebuildTrackCircuit();
\t}
}

void AForgeTrackSpline::LoadTrackSpecFromConfig()
{
\tif (!TrackSpline)
\t{
\t\treturn;
\t}

\tconst FString ConfigPath = FPaths::Combine(FPaths::ProjectConfigDir(), TEXT("TrackSpec.json"));
\tFString JsonText;
\tif (!FFileHelper::LoadFileToString(JsonText, *ConfigPath))
\t{
\t\t// Safe default 12-point oval if TrackSpec.json is missing
\t\tTrackSpline->ClearSplinePoints(false);
\t\tfor (int32 Idx = 0; Idx < 12; ++Idx)
\t\t{
\t\t\tconst float Angle = (static_cast<float>(Idx) / 12.0f) * UE_TWO_PI;
\t\t\tconst FVector Pos(FMath::Cos(Angle) * 6500.0f, FMath::Sin(Angle) * 4200.0f, 25.0f);
\t\t\tTrackSpline->AddSplinePoint(Pos, ESplineCoordinateSpace::Local, false);
\t\t}
\t\tTrackSpline->SetClosedLoop(true, true);
\t\tTrackSpline->UpdateSpline();
\t\treturn;
\t}

\tTSharedPtr<FJsonObject> Root;
\tconst TSharedRef<TJsonReader<>> Reader = TJsonReaderFactory<>::Create(JsonText);
\tif (!FJsonSerializer::Deserialize(Reader, Root) || !Root.IsValid())
\t{
\t\treturn;
\t}

\tdouble WidthVal = 1400.0;
\tif (Root->TryGetNumberField(TEXT("roadWidthCm"), WidthVal))
\t{
\t\tRoadWidthCm = static_cast<float>(WidthVal);
\t}
\tbool bLoop = true;
\tif (Root->TryGetBoolField(TEXT("closedLoop"), bLoop))
\t{
\t\tbClosedLoop = bLoop;
\t}

\tconst TArray<TSharedPtr<FJsonValue>>* PointsArr = nullptr;
\tif (Root->TryGetArrayField(TEXT("points"), PointsArr) && PointsArr->Num() >= 4)
\t{
\t\tTrackSpline->ClearSplinePoints(false);
\t\tfor (const TSharedPtr<FJsonValue>& Item : *PointsArr)
\t\t{
\t\t\tconst TSharedPtr<FJsonObject> PtObj = Item->AsObject();
\t\t\tif (!PtObj.IsValid()) continue;
\t\t\tdouble X = 0.0;
\t\t\tdouble Y = 0.0;
\t\t\tdouble Z = 25.0;
\t\t\tPtObj->TryGetNumberField(TEXT("x"), X);
\t\t\tPtObj->TryGetNumberField(TEXT("y"), Y);
\t\t\tPtObj->TryGetNumberField(TEXT("z"), Z);
\t\t\tTrackSpline->AddSplinePoint(FVector(X, Y, Z), ESplineCoordinateSpace::Local, false);
\t\t}
\t\tTrackSpline->SetClosedLoop(bClosedLoop, true);
\t\tTrackSpline->UpdateSpline();
\t}
}

void AForgeTrackSpline::RebuildTrackCircuit()
{
\tfor (USplineMeshComponent* Seg : SpawnedSplineSegments)
\t{
\t\tif (Seg)
\t\t{
\t\t\tSeg->DestroyComponent();
\t\t}
\t}
\tSpawnedSplineSegments.Empty();

\tif (!TrackSpline || !RoadSegmentMesh)
\t{
\t\treturn;
\t}

\tconst int32 NumPoints = TrackSpline->GetNumberOfSplinePoints();
\tif (NumPoints < 2)
\t{
\t\treturn;
\t}

\tconst int32 NumSegments = bClosedLoop ? NumPoints : NumPoints - 1;
\tconst FVector2D RoadScale(RoadWidthCm / 100.0f, 0.35f);
\tfor (int32 Idx = 0; Idx < NumSegments; ++Idx)
\t{
\t\tconst int32 NextIdx = (Idx + 1) % NumPoints;
\t\tUSplineMeshComponent* SplineMesh = NewObject<USplineMeshComponent>(this);
\t\tif (!SplineMesh) continue;

\t\tSplineMesh->SetMobility(EComponentMobility::Static);
\t\tSplineMesh->SetStaticMesh(RoadSegmentMesh);
\t\tSplineMesh->SetStartScale(RoadScale);
\t\tSplineMesh->SetEndScale(RoadScale);
\t\tSplineMesh->SetCollisionEnabled(ECollisionEnabled::QueryAndPhysics);
\t\tSplineMesh->SetCollisionProfileName(TEXT("BlockAll"));

\t\tconst FVector StartPos = TrackSpline->GetLocationAtSplinePoint(Idx, ESplineCoordinateSpace::Local);
\t\tconst FVector StartTan = TrackSpline->GetTangentAtSplinePoint(Idx, ESplineCoordinateSpace::Local);
\t\tconst FVector EndPos = TrackSpline->GetLocationAtSplinePoint(NextIdx, ESplineCoordinateSpace::Local);
\t\tconst FVector EndTan = TrackSpline->GetTangentAtSplinePoint(NextIdx, ESplineCoordinateSpace::Local);

\t\tSplineMesh->SetStartAndEnd(StartPos, StartTan, EndPos, EndTan, true);
\t\tSplineMesh->AttachToComponent(TrackSpline, FAttachmentTransformRules::KeepRelativeTransform);
\t\tSplineMesh->RegisterComponent();
\t\tSpawnedSplineSegments.Add(SplineMesh);
\t}
}

int32 AForgeTrackSpline::GetPointCount() const
{
\treturn TrackSpline ? TrackSpline->GetNumberOfSplinePoints() : 0;
}

float AForgeTrackSpline::GetTrackLengthMeters() const
{
\treturn TrackSpline ? (TrackSpline->GetSplineLength() * 0.01f) : 0.0f;
}
`,
        },
      );
    }

    if (subsystems.has('Mission')) {
      files.push(
        {
          relativePath: `Source/${mod}/Public/ForgeMissionSubsystem.h`,
          category: 'cpp_header',
          system: 'Mission',
          content: `#pragma once

#include "CoreMinimal.h"
#include "Subsystems/GameInstanceSubsystem.h"
#include "ForgeMissionSubsystem.generated.h"

UENUM(BlueprintType)
enum class EForgeMissionState : uint8
{
\tPending,
\tActive,
\tCompleted,
\tFailed
};

USTRUCT(BlueprintType)
struct FForgeMissionRecord
{
\tGENERATED_BODY()

\tUPROPERTY(EditAnywhere, BlueprintReadWrite)
\tFName MissionId;

\tUPROPERTY(EditAnywhere, BlueprintReadWrite)
\tFText Title;

\tUPROPERTY(EditAnywhere, BlueprintReadWrite)
\tFText Description;

\tUPROPERTY(EditAnywhere, BlueprintReadWrite)
\tEForgeMissionState State = EForgeMissionState::Pending;
};

DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(FOnMissionUpdatedSignature, const FForgeMissionRecord&, Mission);
DECLARE_DYNAMIC_MULTICAST_DELEGATE(FOnAllMissionsCompletedSignature);

UCLASS()
class ${api} UForgeMissionSubsystem : public UGameInstanceSubsystem
{
\tGENERATED_BODY()

public:
\tvirtual void Initialize(FSubsystemCollectionBase& Collection) override;

\tUFUNCTION(BlueprintCallable, Category = "GameForge|Missions")
\tvoid StartMission(FName MissionId);

\tUFUNCTION(BlueprintCallable, Category = "GameForge|Missions")
\tvoid CompleteMission(FName MissionId);

\tUFUNCTION(BlueprintCallable, Category = "GameForge|Missions")
\tvoid FailMission(FName MissionId);

\tUFUNCTION(BlueprintPure, Category = "GameForge|Missions")
\tbool GetActiveMission(FForgeMissionRecord& OutMission) const;

\tUFUNCTION(BlueprintPure, Category = "GameForge|Missions")
\tint32 GetCompletedMissionCount() const;

\tUFUNCTION(BlueprintPure, Category = "GameForge|Missions")
\tint32 GetTotalMissionCount() const { return Missions.Num(); }

\tUFUNCTION(BlueprintPure, Category = "GameForge|Missions")
\tbool AreAllMissionsCompleted() const;

\tUPROPERTY(BlueprintAssignable, Category = "GameForge|Missions")
\tFOnMissionUpdatedSignature OnMissionUpdated;

\tUPROPERTY(BlueprintAssignable, Category = "GameForge|Missions")
\tFOnAllMissionsCompletedSignature OnAllMissionsCompleted;

private:
\tUPROPERTY()
\tTArray<FForgeMissionRecord> Missions;
};
`,
        },
        {
          relativePath: `Source/${mod}/Private/ForgeMissionSubsystem.cpp`,
          category: 'cpp_source',
          system: 'Mission',
          content: `#include "ForgeMissionSubsystem.h"

void UForgeMissionSubsystem::Initialize(FSubsystemCollectionBase& Collection)
{
\tSuper::Initialize(Collection);

\tMissions.Empty();
${spec.missions
  .map(
    (m) => `\t{
\t\tFForgeMissionRecord Entry;
\t\tEntry.MissionId = FName(TEXT("${m.id}"));
\t\tEntry.Title = FText::FromString(TEXT("${m.title.replace(/"/g, '\\"')}"));
\t\tEntry.Description = FText::FromString(TEXT("${m.description.replace(/"/g, '\\"')}"));
\t\tEntry.State = EForgeMissionState::Pending;
\t\tMissions.Add(Entry);
\t}`,
  )
  .join('\n')}
\tif (Missions.Num() > 0)
\t{
\t\tStartMission(Missions[0].MissionId);
\t}
}

void UForgeMissionSubsystem::StartMission(FName MissionId)
{
\tfor (FForgeMissionRecord& Entry : Missions)
\t{
\t\tif (Entry.MissionId == MissionId)
\t\t{
\t\t\tEntry.State = EForgeMissionState::Active;
\t\t\tOnMissionUpdated.Broadcast(Entry);
\t\t\tbreak;
\t\t}
\t}
}

void UForgeMissionSubsystem::CompleteMission(FName MissionId)
{
\tfor (int32 Index = 0; Index < Missions.Num(); ++Index)
\t{
\t\tif (Missions[Index].MissionId == MissionId)
\t\t{
\t\t\tMissions[Index].State = EForgeMissionState::Completed;
\t\t\tOnMissionUpdated.Broadcast(Missions[Index]);
\t\t\tif (Missions.IsValidIndex(Index + 1) && Missions[Index + 1].State == EForgeMissionState::Pending)
\t\t\t{
\t\t\t\tStartMission(Missions[Index + 1].MissionId);
\t\t\t}
\t\t\tbreak;
\t\t}
\t}
\tif (AreAllMissionsCompleted())
\t{
\t\tOnAllMissionsCompleted.Broadcast();
\t}
}

void UForgeMissionSubsystem::FailMission(FName MissionId)
{
\tfor (FForgeMissionRecord& Entry : Missions)
\t{
\t\tif (Entry.MissionId == MissionId)
\t\t{
\t\t\tEntry.State = EForgeMissionState::Failed;
\t\t\tOnMissionUpdated.Broadcast(Entry);
\t\t\tbreak;
\t\t}
\t}
}

bool UForgeMissionSubsystem::GetActiveMission(FForgeMissionRecord& OutMission) const
{
\tfor (const FForgeMissionRecord& Entry : Missions)
\t{
\t\tif (Entry.State == EForgeMissionState::Active)
\t\t{
\t\t\tOutMission = Entry;
\t\t\treturn true;
\t\t}
\t}
\treturn false;
}

int32 UForgeMissionSubsystem::GetCompletedMissionCount() const
{
\tint32 Completed = 0;
\tfor (const FForgeMissionRecord& Entry : Missions)
\t{
\t\tif (Entry.State == EForgeMissionState::Completed)
\t\t{
\t\t\tCompleted += 1;
\t\t}
\t}
\treturn Completed;
}

bool UForgeMissionSubsystem::AreAllMissionsCompleted() const
{
\tif (Missions.Num() == 0)
\t{
\t\treturn false;
\t}
\tfor (const FForgeMissionRecord& Entry : Missions)
\t{
\t\tif (Entry.State != EForgeMissionState::Completed)
\t\t{
\t\t\treturn false;
\t\t}
\t}
\treturn true;
}
`,
        },
      );
    }

    if (subsystems.has('PoliceSystem')) {
      files.push(
        {
          relativePath: `Source/${mod}/Public/ForgePoliceSubsystem.h`,
          category: 'cpp_header',
          system: 'PoliceSystem',
          content: `#pragma once

#include "CoreMinimal.h"
#include "Subsystems/WorldSubsystem.h"
#include "ForgePoliceSubsystem.generated.h"

DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(FOnWantedLevelChangedSignature, int32, NewWantedLevel);

UCLASS()
class ${api} UForgePoliceSubsystem : public UTickableWorldSubsystem
{
\tGENERATED_BODY()

public:
\tvirtual void Tick(float DeltaTime) override;
\tvirtual TStatId GetStatId() const override;

\tUFUNCTION(BlueprintCallable, Category = "GameForge|Police")
\tvoid ReportCrime(float Severity);

\tUFUNCTION(BlueprintCallable, Category = "GameForge|Police")
\tvoid NotifyPlayerSpotted();

\tUFUNCTION(BlueprintPure, Category = "GameForge|Police")
\tint32 GetWantedLevel() const { return WantedLevel; }

\tUPROPERTY(BlueprintAssignable, Category = "GameForge|Police")
\tFOnWantedLevelChangedSignature OnWantedLevelChanged;

private:
\tint32 WantedLevel = 0;
\tfloat HeatPoints = 0.0f;
\tfloat TimeSinceLastSight = 0.0f;
};
`,
        },
        {
          relativePath: `Source/${mod}/Private/ForgePoliceSubsystem.cpp`,
          category: 'cpp_source',
          system: 'PoliceSystem',
          content: `#include "ForgePoliceSubsystem.h"

void UForgePoliceSubsystem::Tick(float DeltaTime)
{
\tSuper::Tick(DeltaTime);

\tif (WantedLevel > 0)
\t{
\t\tTimeSinceLastSight += DeltaTime;
\t\tif (TimeSinceLastSight >= 12.0f)
\t\t{
\t\t\tHeatPoints = FMath::Max(0.0f, HeatPoints - (DeltaTime * 8.0f));
\t\t\tconst int32 Recalculated = FMath::Clamp(FMath::CeilToInt(HeatPoints / 25.0f), 0, 5);
\t\t\tif (Recalculated != WantedLevel)
\t\t\t{
\t\t\t\tWantedLevel = Recalculated;
\t\t\t\tOnWantedLevelChanged.Broadcast(WantedLevel);
\t\t\t}
\t\t}
\t}
}

TStatId UForgePoliceSubsystem::GetStatId() const
{
\tRETURN_QUICK_DECLARE_CYCLE_STAT(UForgePoliceSubsystem, STATGROUP_Tickables);
}

void UForgePoliceSubsystem::ReportCrime(float Severity)
{
\tHeatPoints = FMath::Clamp(HeatPoints + FMath::Max(5.0f, Severity), 0.0f, 125.0f);
\tTimeSinceLastSight = 0.0f;
\tconst int32 NewLevel = FMath::Clamp(FMath::CeilToInt(HeatPoints / 25.0f), 0, 5);
\tif (NewLevel != WantedLevel)
\t{
\t\tWantedLevel = NewLevel;
\t\tOnWantedLevelChanged.Broadcast(WantedLevel);
\t}
}

void UForgePoliceSubsystem::NotifyPlayerSpotted()
{
\tTimeSinceLastSight = 0.0f;
}
`,
        },
      );
    }

    if (subsystems.has('AI')) {
      files.push(
        {
          relativePath: `Source/${mod}/Public/ForgeAIController.h`,
          category: 'cpp_header',
          system: 'AI',
          content: `#pragma once

#include "CoreMinimal.h"
#include "AIController.h"
#include "ForgeAIController.generated.h"

UCLASS()
class ${api} AForgeAIController : public AAIController
{
\tGENERATED_BODY()

public:
\tAForgeAIController();

\tUFUNCTION(BlueprintCallable, Category = "GameForge|AI")
\tvoid SetPatrolTarget(const FVector& TargetLocation);

protected:
\tvirtual void BeginPlay() override;
\tvirtual void Tick(float DeltaSeconds) override;

private:
\tFVector CurrentGoal = FVector::ZeroVector;
\tbool bHasGoal = false;
};
`,
        },
        {
          relativePath: `Source/${mod}/Private/ForgeAIController.cpp`,
          category: 'cpp_source',
          system: 'AI',
          content: `#include "ForgeAIController.h"
#include "Kismet/GameplayStatics.h"
${subsystems.has('PoliceSystem') ? '#include "ForgePoliceSubsystem.h"\n' : ''}
AForgeAIController::AForgeAIController()
{
\tPrimaryActorTick.bCanEverTick = true;
}

void AForgeAIController::BeginPlay()
{
\tSuper::BeginPlay();
}

void AForgeAIController::SetPatrolTarget(const FVector& TargetLocation)
{
\tCurrentGoal = TargetLocation;
\tbHasGoal = true;
\tMoveToLocation(CurrentGoal, 120.0f);
}

void AForgeAIController::Tick(float DeltaSeconds)
{
\tSuper::Tick(DeltaSeconds);

${
  subsystems.has('PoliceSystem')
    ? `\tif (UWorld* World = GetWorld())
\t{
\t\tif (UForgePoliceSubsystem* Police = World->GetSubsystem<UForgePoliceSubsystem>())
\t\t{
\t\t\tif (Police->GetWantedLevel() > 0)
\t\t\t{
\t\t\t\tif (APawn* PlayerPawn = UGameplayStatics::GetPlayerPawn(World, 0))
\t\t\t\t{
\t\t\t\t\tMoveToActor(PlayerPawn, 200.0f);
\t\t\t\t\tif (LineOfSightTo(PlayerPawn))
\t\t\t\t\t{
\t\t\t\t\t\tPolice->NotifyPlayerSpotted();
\t\t\t\t\t}
\t\t\t\t}
\t\t\t}
\t\t}
\t}`
    : `\tif (bHasGoal && GetPawn())
\t{
\t\tif (FVector::Dist2D(GetPawn()->GetActorLocation(), CurrentGoal) < 160.0f)
\t\t{
\t\t\tbHasGoal = false;
\t\t}
\t}`
}
}
`,
        },
      );
    }

    if (subsystems.has('DayNightCycle')) {
      files.push(
        {
          relativePath: `Source/${mod}/Public/ForgeDayNightActor.h`,
          category: 'cpp_header',
          system: 'DayNightCycle',
          content: `#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "ForgeDayNightActor.generated.h"

class ADirectionalLight;

UCLASS()
class ${api} AForgeDayNightActor : public AActor
{
\tGENERATED_BODY()

public:
\tAForgeDayNightActor();
\tvirtual void Tick(float DeltaTime) override;

\tUFUNCTION(BlueprintPure, Category = "GameForge|Environment")
\tfloat GetCurrentHour() const { return CurrentTimeHours; }

\tUPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GameForge|Environment")
\tTObjectPtr<ADirectionalLight> SunLightActor;

\tUPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GameForge|Environment")
\tfloat DayDurationSeconds = 300.0f;

\tUPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GameForge|Environment")
\tfloat CurrentTimeHours = 10.0f;
};
`,
        },
        {
          relativePath: `Source/${mod}/Private/ForgeDayNightActor.cpp`,
          category: 'cpp_source',
          system: 'DayNightCycle',
          content: `#include "ForgeDayNightActor.h"
#include "Engine/DirectionalLight.h"

AForgeDayNightActor::AForgeDayNightActor()
{
\tPrimaryActorTick.bCanEverTick = true;
}

void AForgeDayNightActor::Tick(float DeltaTime)
{
\tSuper::Tick(DeltaTime);

\tif (DayDurationSeconds <= 1.0f)
\t{
\t\treturn;
\t}

\tconst float HoursPerSecond = 24.0f / DayDurationSeconds;
\tCurrentTimeHours = FMath::Fmod(CurrentTimeHours + (DeltaTime * HoursPerSecond), 24.0f);

\tif (SunLightActor)
\t{
\t\tconst float SunPitch = ((CurrentTimeHours / 24.0f) * 360.0f) - 90.0f;
\t\tSunLightActor->SetActorRotation(FRotator(SunPitch, 35.0f, 0.0f));
\t}
}
`,
        },
      );
    }

    if (subsystems.has('SaveSystem')) {
      files.push(
        {
          relativePath: `Source/${mod}/Public/ForgeSaveGame.h`,
          category: 'cpp_header',
          system: 'SaveSystem',
          content: `#pragma once

#include "CoreMinimal.h"
#include "GameFramework/SaveGame.h"
#include "ForgeSaveGame.generated.h"

UCLASS()
class ${api} UForgeSaveGame : public USaveGame
{
\tGENERATED_BODY()

public:
\tUPROPERTY(VisibleAnywhere, Category = "GameForge|Save")
\tFVector SavedPlayerLocation = FVector::ZeroVector;

\tUPROPERTY(VisibleAnywhere, Category = "GameForge|Save")
\tFRotator SavedPlayerRotation = FRotator::ZeroRotator;

\tUPROPERTY(VisibleAnywhere, Category = "GameForge|Save")
\tfloat SavedHealth = 100.0f;

\tUPROPERTY(VisibleAnywhere, Category = "GameForge|Save")
\tFName ActiveMissionId;

\tUFUNCTION(BlueprintCallable, Category = "GameForge|Save")
\tstatic bool SaveCurrentProgress(const FString& SlotName, const FVector& Location, const FRotator& Rotation, float Health, FName MissionId);

\tUFUNCTION(BlueprintCallable, Category = "GameForge|Save")
\tstatic UForgeSaveGame* LoadSavedProgress(const FString& SlotName);
};
`,
        },
        {
          relativePath: `Source/${mod}/Private/ForgeSaveGame.cpp`,
          category: 'cpp_source',
          system: 'SaveSystem',
          content: `#include "ForgeSaveGame.h"
#include "Kismet/GameplayStatics.h"

bool UForgeSaveGame::SaveCurrentProgress(const FString& SlotName, const FVector& Location, const FRotator& Rotation, float Health, FName MissionId)
{
\tUForgeSaveGame* Instance = Cast<UForgeSaveGame>(UGameplayStatics::CreateSaveGameObject(UForgeSaveGame::StaticClass()));
\tif (!Instance)
\t{
\t\treturn false;
\t}

\tInstance->SavedPlayerLocation = Location;
\tInstance->SavedPlayerRotation = Rotation;
\tInstance->SavedHealth = Health;
\tInstance->ActiveMissionId = MissionId;
\treturn UGameplayStatics::SaveGameToSlot(Instance, SlotName, 0);
}

UForgeSaveGame* UForgeSaveGame::LoadSavedProgress(const FString& SlotName)
{
\tif (!UGameplayStatics::DoesSaveGameExist(SlotName, 0))
\t{
\t\treturn nullptr;
\t}
\treturn Cast<UForgeSaveGame>(UGameplayStatics::LoadGameFromSlot(SlotName, 0));
}
`,
        },
      );
    }

    if (subsystems.has('UI')) {
      files.push(
        {
          relativePath: `Source/${mod}/Public/ForgeHUDWidget.h`,
          category: 'cpp_header',
          system: 'UI',
          content: `#pragma once

#include "CoreMinimal.h"
#include "Blueprint/UserWidget.h"
#include "ForgeHUDWidget.generated.h"

UCLASS()
class ${api} UForgeHUDWidget : public UUserWidget
{
\tGENERATED_BODY()

public:
\tUFUNCTION(BlueprintImplementableEvent, Category = "GameForge|UI")
\tvoid UpdateHealthDisplay(float HealthPercent);

\tUFUNCTION(BlueprintImplementableEvent, Category = "GameForge|UI")
\tvoid UpdateMissionDisplay(const FText& MissionTitle);

\tUFUNCTION(BlueprintImplementableEvent, Category = "GameForge|UI")
\tvoid UpdateWantedLevelDisplay(int32 WantedLevel);

\tUFUNCTION(BlueprintImplementableEvent, Category = "GameForge|UI")
\tvoid UpdateObjectiveProgress(int32 Completed, int32 Total);

\tUFUNCTION(BlueprintImplementableEvent, Category = "GameForge|UI")
\tvoid UpdateRaceTelemetry(int32 CurrentLap, int32 TotalLaps, float ElapsedSeconds, float SpeedKmh);

\tUFUNCTION(BlueprintImplementableEvent, Category = "GameForge|UI")
\tvoid UpdateForzaTelemetry(
\t\tfloat SpeedKmh,
\t\tfloat SpeedMph,
\t\tfloat Rpm,
\t\tint32 Gear,
\t\tint32 CurrentLap,
\t\tint32 TotalLaps,
\t\tfloat ElapsedSeconds,
\t\tfloat CheckpointDistanceMeters,
\t\tint32 RacePosition,
\t\tfloat DriftScore);
};
`,
        },
        {
          relativePath: `Source/${mod}/Private/ForgeHUDWidget.cpp`,
          category: 'cpp_source',
          system: 'UI',
          content: `#include "ForgeHUDWidget.h"
`,
        },
      );
    }

    if (subsystems.has('Combat')) {
      files.push(
        {
          relativePath: `Source/${mod}/Public/ForgeCombatComponent.h`,
          category: 'cpp_header',
          system: 'Combat',
          content: `#pragma once

#include "CoreMinimal.h"
#include "Components/ActorComponent.h"
#include "ForgeCombatComponent.generated.h"

UCLASS(ClassGroup=(GameForge), meta=(BlueprintSpawnableComponent))
class ${api} UForgeCombatComponent : public UActorComponent
{
\tGENERATED_BODY()

public:
\tUForgeCombatComponent();

\tUFUNCTION(BlueprintCallable, Category = "GameForge|Combat")
\tbool PerformPrimaryAttack();

\tUPROPERTY(EditDefaultsOnly, Category = "GameForge|Combat")
\tfloat AttackRange = 220.0f;

\tUPROPERTY(EditDefaultsOnly, Category = "GameForge|Combat")
\tfloat BaseDamage = 25.0f;
};
`,
        },
        {
          relativePath: `Source/${mod}/Private/ForgeCombatComponent.cpp`,
          category: 'cpp_source',
          system: 'Combat',
          content: `#include "ForgeCombatComponent.h"
#include "ForgeCharacter.h"
#include "Engine/World.h"

UForgeCombatComponent::UForgeCombatComponent()
{
\tPrimaryComponentTick.bCanEverTick = false;
}

bool UForgeCombatComponent::PerformPrimaryAttack()
{
\tAActor* OwnerActor = GetOwner();
\tif (!OwnerActor || !GetWorld())
\t{
\t\treturn false;
\t}

\tFHitResult Hit;
\tFCollisionQueryParams Params;
\tParams.AddIgnoredActor(OwnerActor);
\tconst FVector Start = OwnerActor->GetActorLocation();
\tconst FVector End = Start + (OwnerActor->GetActorForwardVector() * AttackRange);

\tif (GetWorld()->LineTraceSingleByChannel(Hit, Start, End, ECC_Pawn, Params))
\t{
\t\tif (AForgeCharacter* TargetChar = Cast<AForgeCharacter>(Hit.GetActor()))
\t\t{
\t\t\tTargetChar->ApplyHealthDelta(-BaseDamage);
\t\t\treturn true;
\t\t}
\t}
\treturn false;
}
`,
        },
      );
    }

    if (subsystems.has('Inventory')) {
      files.push(
        {
          relativePath: `Source/${mod}/Public/ForgeInventoryComponent.h`,
          category: 'cpp_header',
          system: 'Inventory',
          content: `#pragma once

#include "CoreMinimal.h"
#include "Components/ActorComponent.h"
#include "ForgeInventoryComponent.generated.h"

UCLASS(ClassGroup=(GameForge), meta=(BlueprintSpawnableComponent))
class ${api} UForgeInventoryComponent : public UActorComponent
{
\tGENERATED_BODY()

public:
\tUForgeInventoryComponent();

\tUFUNCTION(BlueprintCallable, Category = "GameForge|Inventory")
\tbool AddItem(FName ItemId, int32 Quantity);

\tUFUNCTION(BlueprintPure, Category = "GameForge|Inventory")
\tint32 GetItemCount(FName ItemId) const;

private:
\tTMap<FName, int32> Items;
};
`,
        },
        {
          relativePath: `Source/${mod}/Private/ForgeInventoryComponent.cpp`,
          category: 'cpp_source',
          system: 'Inventory',
          content: `#include "ForgeInventoryComponent.h"

UForgeInventoryComponent::UForgeInventoryComponent()
{
\tPrimaryComponentTick.bCanEverTick = false;
}

bool UForgeInventoryComponent::AddItem(FName ItemId, int32 Quantity)
{
\tif (ItemId.IsNone() || Quantity <= 0)
\t{
\t\treturn false;
\t}
\tItems.FindOrAdd(ItemId) += Quantity;
\treturn true;
}

int32 UForgeInventoryComponent::GetItemCount(FName ItemId) const
{
\tconst int32* Found = Items.Find(ItemId);
\treturn Found ? *Found : 0;
}
`,
        },
      );
    }

    if (subsystems.has('Audio')) {
      files.push(
        {
          relativePath: `Source/${mod}/Public/ForgeAudioSubsystem.h`,
          category: 'cpp_header',
          system: 'Audio',
          content: `#pragma once

#include "CoreMinimal.h"
#include "Subsystems/GameInstanceSubsystem.h"
#include "ForgeAudioSubsystem.generated.h"

class USoundBase;

UCLASS()
class ${api} UForgeAudioSubsystem : public UGameInstanceSubsystem
{
\tGENERATED_BODY()

public:
\tUFUNCTION(BlueprintCallable, Category = "GameForge|Audio")
\tvoid PlayWorldEventSound(USoundBase* SoundAsset, const FVector& Location);
};
`,
        },
        {
          relativePath: `Source/${mod}/Private/ForgeAudioSubsystem.cpp`,
          category: 'cpp_source',
          system: 'Audio',
          content: `#include "ForgeAudioSubsystem.h"
#include "Kismet/GameplayStatics.h"
#include "Sound/SoundBase.h"

void UForgeAudioSubsystem::PlayWorldEventSound(USoundBase* SoundAsset, const FVector& Location)
{
\tif (SoundAsset && GetWorld())
\t{
\t\tUGameplayStatics::PlaySoundAtLocation(GetWorld(), SoundAsset, Location);
\t}
}
`,
        },
      );
    }

    // Real Unreal Engine 5 Functional Tests (AFunctionalTest)
    files.push(
      {
        relativePath: `Source/${mod}/Tests/${mod}FunctionalTests.h`,
        category: 'test',
        system: 'Core',
        content: `#pragma once

#include "CoreMinimal.h"
#include "FunctionalTest.h"
#include "${mod}FunctionalTests.generated.h"

UCLASS()
class ${api} A${mod}CoreFunctionalTest : public AFunctionalTest
{
\tGENERATED_BODY()

public:
\tvirtual void StartTest() override;
};
`,
      },
      {
        relativePath: `Source/${mod}/Tests/${mod}FunctionalTests.cpp`,
        category: 'test',
        system: 'Core',
        content: `#include "${mod}FunctionalTests.h"
#include "ForgeCharacter.h"
#include "ForgePlayerController.h"
#include "Kismet/GameplayStatics.h"
${subsystems.has('Vehicle') ? '#include "ForgeVehiclePawn.h"\n' : ''}${subsystems.has('RaceSystem') ? '#include "ForgeRaceManager.h"\n#include "ForgeTrackSpline.h"\n' : ''}${subsystems.has('Mission') ? '#include "ForgeMissionSubsystem.h"\n' : ''}${subsystems.has('PoliceSystem') ? '#include "ForgePoliceSubsystem.h"\n' : ''}
void A${mod}CoreFunctionalTest::StartTest()
{
\tSuper::StartTest();

\tUWorld* World = GetWorld();
\tif (!World)
\t{
\t\tFinishTest(EFunctionalTestResult::Failed, TEXT("No active UWorld for functional test."));
\t\treturn;
\t}

\tAPlayerController* PC = UGameplayStatics::GetPlayerController(World, 0);
\tif (!Cast<AForgePlayerController>(PC))
\t{
\t\tFinishTest(EFunctionalTestResult::Failed, TEXT("Active PlayerController is not AForgePlayerController."));
\t\treturn;
\t}

${
  subsystems.has('RaceSystem') && subsystems.has('Vehicle')
    ? `\tAForgeVehiclePawn* RaceVehicle = Cast<AForgeVehiclePawn>(PC->GetPawn());
\tif (!RaceVehicle)
\t{
\t\tFinishTest(EFunctionalTestResult::Failed, TEXT("Racing Pawn is not AForgeVehiclePawn."));
\t\treturn;
\t}
\tRaceVehicle->ApplyThrottle(1.0f);
\tRaceVehicle->ApplySteering(0.25f);
\tif (AForgeTrackSpline* SplineTrack = Cast<AForgeTrackSpline>(UGameplayStatics::GetActorOfClass(World, AForgeTrackSpline::StaticClass())))
\t{
\t\tif (SplineTrack->GetPointCount() < 4)
\t\t{
\t\t\tFinishTest(EFunctionalTestResult::Failed, TEXT("ForgeTrackSpline circuit has fewer than 4 spline points."));
\t\t\treturn;
\t\t}
\t}
\tif (AForgeRaceManager* RaceMgr = Cast<AForgeRaceManager>(UGameplayStatics::GetActorOfClass(World, AForgeRaceManager::StaticClass())))
\t{
\t\tRaceMgr->StartRace();
\t\tif (!RaceMgr->NotifyCheckpointReached(0, true) || RaceMgr->GetNextCheckpointIndex() != 1)
\t\t{
\t\t\tFinishTest(EFunctionalTestResult::Failed, TEXT("Race checkpoint progression failed."));
\t\t\treturn;
\t\t}
\t}`
    : `\tif (!Cast<AForgeCharacter>(PC->GetPawn()))
\t{
\t\tFinishTest(EFunctionalTestResult::Failed, TEXT("Controlled Pawn is not AForgeCharacter."));
\t\treturn;
\t}`
}

${
  subsystems.has('PoliceSystem')
    ? `\tif (UForgePoliceSubsystem* Police = World->GetSubsystem<UForgePoliceSubsystem>())
\t{
\t\tPolice->ReportCrime(30.0f);
\t\tif (Police->GetWantedLevel() <= 0)
\t\t{
\t\t\tFinishTest(EFunctionalTestResult::Failed, TEXT("Police wanted level failed to escalate on crime report."));
\t\t\treturn;
\t\t}
\t}\n`
    : ''
}${
  subsystems.has('Mission')
    ? `\tif (UGameInstance* GI = World->GetGameInstance())
\t{
\t\tif (UForgeMissionSubsystem* Missions = GI->GetSubsystem<UForgeMissionSubsystem>())
\t\t{
\t\t\tFForgeMissionRecord Active;
\t\t\tif (!Missions->GetActiveMission(Active))
\t\t\t{
\t\t\t\tFinishTest(EFunctionalTestResult::Failed, TEXT("No active mission initialized in UForgeMissionSubsystem."));
\t\t\t\treturn;
\t\t\t}
\t\t}
\t}\n`
    : ''
}\tFinishTest(EFunctionalTestResult::Succeeded, TEXT("All active GAMEFORGE AI runtime systems verified."));
}
`,
      },
    );

    // Real Qwen2.5-Coder invocation for prompt-tailored UE5 C++ extension component + optional prompt-specific modules
    let usedLocalModel: string | null = null;
    let aiGenerationStatus: 'AI_GENERATED' | 'AI_GENERATION_BLOCKED' | 'FAILED' = 'AI_GENERATION_BLOCKED';

    if (options?.modelManager && options?.coderModelTag) {
      const status = await options.modelManager.checkStatus(options.signal);
      const coderMatch = matchOllamaModel(
        status.installedModels,
        options.coderModelTag,
        status.modelDetails,
      );

      if (!status.running || !coderMatch.installed) {
        const blockError = !status.running
          ? `Ollama daemon offline (${status.error ?? 'unreachable'})`
          : coderMatch.reason;
        aiCalls.push({
          id: `ai_coder_${Date.now()}`,
          role: 'coder',
          modelTag: options.coderModelTag,
          task: 'Generate prompt-specific UE5 C++ gameplay systems',
          inputPreview: spec.originalPrompt.slice(0, 160),
          outputPreview: '',
          status: 'AI_GENERATION_BLOCKED',
          durationMs: 0,
          error: blockError,
          generatedFilePaths: [],
          timestamp: new Date().toISOString(),
        });
      } else {
        const resolvedTag = coderMatch.matchedTag ?? options.coderModelTag;
        let totalDuration = 0;
        let lastErr = 'Validation failed';
        let lastOut = '';
        let succeeded = false;

        const knownHeaders = new Set(
          files
            .filter((f) => f.relativePath.endsWith('.h'))
            .map((f) => f.relativePath.split('/').pop() ?? ''),
        );
        knownHeaders.add(`${mod}GameMode.h`);
        knownHeaders.add('ForgePromptGameplayExtension.h');

        const promptRequirementsSummary = spec.originalRequirements
          .slice(0, 8)
          .map((r, i) => `${i + 1}. ${r}`)
          .join(' | ');
        const missionsSummary = spec.missions
          .map((m) => `${m.id}:${m.title} (${m.objectiveType})`)
          .join(', ');

        for (let attempt = 1; attempt <= 2; attempt += 1) {
          if (options.signal?.aborted) {
            const abortErr = new Error('Code generation aborted.');
            abortErr.name = 'AbortError';
            throw abortErr;
          }

          const promptUser = [
            `Project module: ${mod} (API macro: ${api}).`,
            `Genre: ${spec.genre}. Perspective: ${spec.perspective}. Subsystems: ${spec.requiredSubsystems.join(', ')}.`,
            `Requirements: ${promptRequirementsSummary || spec.originalPrompt.slice(0, 220)}.`,
            missionsSummary ? `Missions: ${missionsSummary}.` : '',
            `Create a valid UE5 UActorComponent class named UForgePromptGameplayExtension declared in ForgePromptGameplayExtension.h and implemented in ForgePromptGameplayExtension.cpp implementing prompt-specific mechanics, state tracking, and Blueprint-callable hooks for: ${spec.originalPrompt.slice(0, 240)}.`,
            'Optionally include an "additionalSystems" array of extra UE5 actor/component classes [{ "fileBase": "ForgePrompt...", "system": "Core", "headerCode": "...", "cppCode": "..." }] for distinct mechanics or win/loss rules.',
            'Return ONLY valid JSON with exact string keys "headerCode" and "cppCode" (and optional "additionalSystems").',
            `Rules: Never emit TODO/FIXME stubs or markdown fences. Every header must start with #pragma once, include "CoreMinimal.h", end #includes with "<FileBase>.generated.h", contain UCLASS(...) with ${api} export macro and GENERATED_BODY(). Every cpp must start with #include "<FileBase>.h" and balance all braces.`,
            attempt === 2 ? `CRITICAL RETRY FIX: Previous output failed validation (${lastErr}).` : '',
          ]
            .filter(Boolean)
            .join(' ');

          const res = await options.modelManager.generateCompletion(
            resolvedTag,
            'You are a senior Unreal Engine 5 C++ engineer. Produce compilable UHT-compliant UE5 headers and cpp files as strict JSON.',
            promptUser,
            {
              formatJson: true,
              temperature: 0.15,
              enforceSequentialSwap: options.enforceSequentialSwap ?? true,
              signal: options.signal,
            },
          );
          totalDuration += res.durationMs;
          lastOut = res.text;
          if (!res.ok) {
            lastErr = res.error ?? 'Ollama generation failed';
            continue;
          }
          try {
            const parsed = JSON.parse(res.text) as {
              headerCode?: string;
              cppCode?: string;
              additionalSystems?: Array<{
                fileBase?: string;
                system?: GameSubsystemType | 'Core';
                headerCode?: string;
                cppCode?: string;
              }>;
            };
            const hCode = stripMarkdownCodeFences(parsed.headerCode ?? '');
            const cppCode = stripMarkdownCodeFences(parsed.cppCode ?? '');
            if (!validateGeneratedUeHeader(hCode, 'ForgePromptGameplayExtension', knownHeaders, mod)) {
              lastErr = 'Header failed UE5 UHT / brace / .generated.h / stub / include validation';
              continue;
            }
            if (!validateGeneratedUeCpp(cppCode, 'ForgePromptGameplayExtension.h', knownHeaders, mod)) {
              lastErr = 'CPP source failed brace, stub, or include validation';
              continue;
            }

            const generatedPaths: string[] = [];
            const hPath = `Source/${mod}/Public/ForgePromptGameplayExtension.h`;
            const cPath = `Source/${mod}/Private/ForgePromptGameplayExtension.cpp`;
            files.push(
              { relativePath: hPath, category: 'cpp_header', system: 'Core', content: `${hCode}\n` },
              { relativePath: cPath, category: 'cpp_source', system: 'Core', content: `${cppCode}\n` },
            );
            generatedPaths.push(hPath, cPath);

            // Validate and add any prompt-specific additional systems returned by Qwen2.5-Coder
            if (Array.isArray(parsed.additionalSystems)) {
              const extraKnownHeaders = new Set(knownHeaders);
              for (const extra of parsed.additionalSystems.slice(0, 4)) {
                const rawBase = sanitizeIdentifier(extra.fileBase ?? '', '');
                if (!rawBase || rawBase === 'ForgePromptGameplayExtension') continue;
                extraKnownHeaders.add(`${rawBase}.h`);
              }

              for (const extra of parsed.additionalSystems.slice(0, 4)) {
                const rawBase = sanitizeIdentifier(extra.fileBase ?? '', '');
                if (!rawBase || rawBase === 'ForgePromptGameplayExtension') continue;
                const eh = stripMarkdownCodeFences(extra.headerCode ?? '');
                const ec = stripMarkdownCodeFences(extra.cppCode ?? '');
                if (
                  validateGeneratedUeHeader(eh, rawBase, extraKnownHeaders, mod) &&
                  validateGeneratedUeCpp(ec, `${rawBase}.h`, extraKnownHeaders, mod)
                ) {
                  const ehPath = `Source/${mod}/Public/${rawBase}.h`;
                  const ecPath = `Source/${mod}/Private/${rawBase}.cpp`;
                  files.push(
                    {
                      relativePath: ehPath,
                      category: 'cpp_header',
                      system: extra.system ?? 'Core',
                      content: `${eh}\n`,
                    },
                    {
                      relativePath: ecPath,
                      category: 'cpp_source',
                      system: extra.system ?? 'Core',
                      content: `${ec}\n`,
                    },
                  );
                  generatedPaths.push(ehPath, ecPath);
                }
              }
            }

            // Wire UForgePromptGameplayExtension cleanly into AForgePlayerController when AI generation succeeds
            const pcIdx = files.findIndex((f) =>
              f.relativePath.endsWith('ForgePlayerController.cpp'),
            );
            if (pcIdx >= 0 && !files[pcIdx].content.includes('ForgePromptGameplayExtension.h')) {
              const pcOrig = files[pcIdx].content;
              const withInclude = pcOrig.replace(
                '#include "ForgePlayerController.h"\n',
                '#include "ForgePlayerController.h"\n#include "ForgePromptGameplayExtension.h"\n',
              );
              const withInit = withInclude.replace(
                '\tSuper::BeginPlay();\n',
                `\tSuper::BeginPlay();\n\tif (APawn* ControlledPawn = GetPawn())\n\t{\n\t\tif (!ControlledPawn->FindComponentByClass<UForgePromptGameplayExtension>())\n\t\t{\n\t\t\tif (UForgePromptGameplayExtension* PromptExt = NewObject<UForgePromptGameplayExtension>(ControlledPawn))\n\t\t\t{\n\t\t\t\tPromptExt->RegisterComponent();\n\t\t\t}\n\t\t}\n\t}\n`,
              );
              files[pcIdx] = { ...files[pcIdx], content: withInit };
            }

            usedLocalModel = resolvedTag;
            aiGenerationStatus = 'AI_GENERATED';
            succeeded = true;
            aiCalls.push({
              id: `ai_coder_${Date.now()}`,
              role: 'coder',
              modelTag: resolvedTag,
              task: 'Generate prompt-specific UE5 C++ gameplay systems',
              inputPreview: promptUser.slice(0, 160),
              outputPreview: hCode.slice(0, 220),
              status: 'SUCCESS',
              durationMs: totalDuration,
              generatedFilePaths: generatedPaths,
              timestamp: new Date().toISOString(),
            });
            break;
          } catch (err) {
            lastErr = err instanceof Error ? err.message : 'Invalid JSON output';
          }
        }

        if (!succeeded) {
          aiGenerationStatus = 'FAILED';
          aiCalls.push({
            id: `ai_coder_${Date.now()}`,
            role: 'coder',
            modelTag: resolvedTag,
            task: 'Generate prompt-specific UE5 C++ gameplay systems',
            inputPreview: spec.originalPrompt.slice(0, 160),
            outputPreview: lastOut.slice(0, 220),
            status: 'FAILED',
            durationMs: totalDuration,
            error: lastErr,
            generatedFilePaths: [],
            timestamp: new Date().toISOString(),
          });
        }
      }
    }

    return { files, usedLocalModel, aiCalls, aiGenerationStatus };
  }
}
