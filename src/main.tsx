import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './app/App'
import { DesktopLyrics } from './features/player/components/DesktopLyrics'

import { applyNetworkValues, readNetworkValues } from './features/player/services/networkSettings'

async function start() {
  if (location.hash !== '#desktop-lyrics') {
    try {
      await applyNetworkValues(readNetworkValues())
    } catch (error) {
      console.error('无法应用串流设置', error)
    }
  }
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      {location.hash === '#desktop-lyrics' ? <DesktopLyrics /> : <App />}
    </StrictMode>,
  )
}

void start()
