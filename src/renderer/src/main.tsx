import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { installWindowDropGuard } from './lib/window-drop-guard'
import './styles.css'

// 文件被拖到导入拖放区之外时，阻止浏览器默认的「打开被拖入文件」导航
installWindowDropGuard(window)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
