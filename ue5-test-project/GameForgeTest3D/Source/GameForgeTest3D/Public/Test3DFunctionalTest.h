#pragma once

#include "CoreMinimal.h"
#include "FunctionalTest.h"
#include "Test3DFunctionalTest.generated.h"

UCLASS()
class GAMEFORGETEST3D_API ATest3DFunctionalTest : public AFunctionalTest
{
	GENERATED_BODY()

protected:
	virtual void StartTest() override;
};
