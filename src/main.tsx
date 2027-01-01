import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './app/App'
import { DesktopLyrics } from './features/player/components/DesktopLyrics'

import { applyNetworkValues, readNetworkValues } from './features/player/services/networkSettings'
import { initializeIdentity } from './features/player/services/libraryIdentity'

async function start() {
  if (import.meta.env.DEV && new URLSearchParams(location.search).get('recap') === 'demo') {
    const { RecapPreview } = await import('./features/player/recap/RecapPreview')
    document.title = '2026 年度听歌报告 · SpMusic'
    document.documentElement.lang = 'zh-CN'
    createRoot(document.getElementById('root')!).render(<RecapPreview />)
    return
  }
  const isDesktopLyrics =
    location.hash === '#desktop-lyrics' || location.hash.startsWith('#desktop-lyrics?')
  if (!isDesktopLyrics) {
    await initializeIdentity()
    try {
      await applyNetworkValues(readNetworkValues())
    } catch (error) {
      console.error('无法应用串流设置', error)
    }
  }
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      {isDesktopLyrics ? <DesktopLyrics /> : <App />}
    </StrictMode>,
  )
}

void start()
