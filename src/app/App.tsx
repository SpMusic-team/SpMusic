import { useEffect } from 'react'
import { AppearanceProvider } from '@/features/appearance/components/AppearanceProvider'
import { LocaleBridge } from '@/features/i18n/LocaleBridge'
import { AppUpdateNotifier } from '@/features/player/components/AppUpdatePanel'
import { PlayerShell } from '@/features/player/components/PlayerShell'
import { installRuntimeDiagnostics } from '@/features/player/model/runtimeDiagnostics'
import { Toaster } from '@/components/ui/sonner'

function App() {
  useEffect(() => {
    installRuntimeDiagnostics()
  }, [])

  return (
    <AppearanceProvider>
      <LocaleBridge />
      <PlayerShell />
      <AppUpdateNotifier />
      <Toaster position="bottom-right" />
    </AppearanceProvider>
  )
}

export default App
