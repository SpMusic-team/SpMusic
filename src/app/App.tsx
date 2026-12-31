import { AppearanceProvider } from '@/features/appearance/components/AppearanceProvider'
import { AppUpdateNotifier } from '@/features/player/components/AppUpdatePanel'
import { PlayerShell } from '@/features/player/components/PlayerShell'
import { Toaster } from '@/components/ui/sonner'

function App() {
  return (
    <AppearanceProvider>
      <PlayerShell />
      <AppUpdateNotifier />
      <Toaster position="bottom-right" />
    </AppearanceProvider>
  )
}

export default App
