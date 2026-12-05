import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app/App'
import { registerServiceWorker } from './features/pwa/registration'
import './styles/index.css'

const root = document.getElementById('root')
if (!root) throw new Error('Не найден элемент #root')

registerServiceWorker()

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
