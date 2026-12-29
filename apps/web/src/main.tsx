import './lib/theme'
import './styles/base.css'
import './styles/controls.css'
import './styles/workspace.css'
import './styles/ask.css'
import './styles/document.css'
import './styles/prose.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
