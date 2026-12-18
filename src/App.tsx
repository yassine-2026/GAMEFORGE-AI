import { useEffect, useState } from 'react';
import { CreateGameScreen } from './components/CreateGameScreen';
import { InstallerScreen } from './components/InstallerScreen';
import { getPersistedInstallState } from './core/runtimeClient';
import type { InstallStateRecord } from './core/types';

export default function App() {
  const [installState, setInstallState] = useState<InstallStateRecord | null>(
    null,
  );
  const [phase, setPhase] = useState<'installer' | 'studio'>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('autostart') === '1') {
        return 'studio';
      }
    }
    return 'installer';
  });

  useEffect(() => {
    document.documentElement.lang = 'ar';
    document.documentElement.dir = 'rtl';

    getPersistedInstallState()
      .then((saved) => {
        if (saved) {
          setInstallState(saved);
          // Auto-transition strictly when previous real verification confirmed all components ready
          if (saved.allCriticalReady) {
            setPhase('studio');
          }
        }
      })
      .catch(() => {
        // Stay on installer screen if backend/runtime is unreachable
      });
  }, []);

  if (phase === 'installer') {
    return (
      <InstallerScreen
        initialState={installState}
        onAutoEnterStudio={(nextState) => {
          setInstallState(nextState);
          setPhase('studio');
        }}
      />
    );
  }

  return <CreateGameScreen />;
}
