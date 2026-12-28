import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './app/App'
import { DesktopLyrics } from './features/player/components/DesktopLyrics'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {location.hash === '#desktop-lyrics' ? <DesktopLyrics /> : <App />}
  </StrictMode>,
)
