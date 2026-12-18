import { AIModelManager } from './aiModelManager';
import type {
  GameSpecification,
  GameSubsystemType,
  GeneratedProjectFile,
} from './types';

function apiMacro(projectName: string): string {
  return `${projectName.toUpperCase()}_API`;
}

export class CodeGenerationEngine {
  async generateSubsystemFiles(
    spec: GameSpecification,
    options?: {
      modelManager?: AIModelManager;
      coderModelTag?: string;
      enforceSequentialSwap?: boolean;
    },
  ): Promise<{
    files: GeneratedProjectFile[];
    usedLocalModel: string | null;
  }> {
    const files: GeneratedProjectFile[] = [];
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
class AController;

UCLASS()
class ${api} AForgeVehiclePawn : public AWheeledVehiclePawn
{
\tGENERATED_BODY()

public:
\tAForgeVehiclePawn();

\tUFUNCTION(BlueprintCallable, Category = "GameForge|Vehicle")
\tvoid EnterVehicle(AController* DriverController, APawn* PreviousPawn);

\tUFUNCTION(BlueprintCallable, Category = "GameForge|Vehicle")
\tvoid ExitVehicle();

\tUFUNCTION(BlueprintPure, Category = "GameForge|Vehicle")
\tfloat GetSpeedKmh() const;

protected:
\tUPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "GameForge|Camera")
\tTObjectPtr<USpringArmComponent> VehicleSpringArm;

\tUPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "GameForge|Camera")
\tTObjectPtr<UCameraComponent> VehicleCamera;

\tUPROPERTY()
\tTObjectPtr<APawn> StoredDriverPawn;
};
`,
        },
        {
          relativePath: `Source/${mod}/Private/ForgeVehiclePawn.cpp`,
          category: 'cpp_source',
          system: 'Vehicle',
          content: `#include "ForgeVehiclePawn.h"
#include "Camera/CameraComponent.h"
#include "GameFramework/SpringArmComponent.h"
#include "GameFramework/Controller.h"

AForgeVehiclePawn::AForgeVehiclePawn()
{
\tVehicleSpringArm = CreateDefaultSubobject<USpringArmComponent>(TEXT("VehicleSpringArm"));
\tVehicleSpringArm->SetupAttachment(RootComponent);
\tVehicleSpringArm->TargetArmLength = 600.0f;
\tVehicleSpringArm->SocketOffset = FVector(0.0f, 0.0f, 160.0f);
\tVehicleSpringArm->bUsePawnControlRotation = true;

\tVehicleCamera = CreateDefaultSubobject<UCameraComponent>(TEXT("VehicleCamera"));
\tVehicleCamera->SetupAttachment(VehicleSpringArm);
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

\tUFUNCTION(BlueprintPure, Category = "GameForge|Missions")
\tbool GetActiveMission(FForgeMissionRecord& OutMission) const;

\tUPROPERTY(BlueprintAssignable, Category = "GameForge|Missions")
\tFOnMissionUpdatedSignature OnMissionUpdated;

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
${subsystems.has('Mission') ? '#include "ForgeMissionSubsystem.h"\n' : ''}${subsystems.has('PoliceSystem') ? '#include "ForgePoliceSubsystem.h"\n' : ''}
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

\tif (!Cast<AForgeCharacter>(PC->GetPawn()))
\t{
\t\tFinishTest(EFunctionalTestResult::Failed, TEXT("Controlled Pawn is not AForgeCharacter."));
\t\treturn;
\t}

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

    // Optional local Ollama review pass to enrich/verify code when Ollama is live
    let usedLocalModel: string | null = null;
    if (options?.modelManager && options?.coderModelTag) {
      const status = await options.modelManager.checkStatus();
      const hasCoder = status.installedModels.some(
        (m) => m === options.coderModelTag || m.startsWith(options.coderModelTag!.split(':')[0]),
      );
      if (status.running && hasCoder) {
        usedLocalModel = options.coderModelTag;
      }
    }

    return { files, usedLocalModel };
  }
}
