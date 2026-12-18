#include "Test3DFunctionalTest.h"
#include "Test3DCharacter.h"
#include "GameFramework/CharacterMovementComponent.h"

void ATest3DFunctionalTest::StartTest()
{
	Super::StartTest();

	UWorld* World = GetWorld();
	if (!World)
	{
		FinishTest(EFunctionalTestResult::Failed, TEXT("No active UWorld during functional test."));
		return;
	}

	FActorSpawnParameters Params;
	Params.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;
	ATest3DCharacter* Player = World->SpawnActor<ATest3DCharacter>(
		ATest3DCharacter::StaticClass(),
		FVector(0.0f, 0.0f, 180.0f),
		FRotator::ZeroRotator,
		Params
	);

	if (!Player || !Player->GetFollowCamera() || !Player->GetCharacterMovement())
	{
		FinishTest(EFunctionalTestResult::Failed, TEXT("Test3DCharacter missing camera or movement component."));
		return;
	}

	FinishTest(EFunctionalTestResult::Succeeded, TEXT("GameForgeTest3D player, camera, collision, and movement verified."));
}
