#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Character.h"
#include "Test3DCharacter.generated.h"

class USpringArmComponent;
class UCameraComponent;

UCLASS()
class GAMEFORGETEST3D_API ATest3DCharacter : public ACharacter
{
	GENERATED_BODY()

public:
	ATest3DCharacter();

	UFUNCTION(BlueprintPure, Category="Camera")
	UCameraComponent* GetFollowCamera() const { return FollowCamera; }

protected:
	virtual void SetupPlayerInputComponent(UInputComponent* PlayerInputComponent) override;
	void MoveForward(float Value);
	void MoveRight(float Value);
	void Turn(float Value);
	void LookUp(float Value);

	UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Camera")
	TObjectPtr<USpringArmComponent> CameraBoom;

	UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category="Camera")
	TObjectPtr<UCameraComponent> FollowCamera;
};
