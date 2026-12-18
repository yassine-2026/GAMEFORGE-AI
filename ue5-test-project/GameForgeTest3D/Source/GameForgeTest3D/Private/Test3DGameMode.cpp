#include "Test3DGameMode.h"
#include "Test3DCharacter.h"

ATest3DGameMode::ATest3DGameMode()
{
	DefaultPawnClass = ATest3DCharacter::StaticClass();
}
