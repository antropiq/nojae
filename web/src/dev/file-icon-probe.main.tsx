import { createRoot } from 'react-dom/client'

import { Providers } from '../app/providers'
import { FileIconProbe } from './file-icon-probe'

import '@fontsource/jetbrains-mono/400.css'

// Dev-only entry, reached from `file-icon-probe.html`. It is not linked from the
// app and not an input of `vite build`, so the shipped bundle never sees it.
const container = document.getElementById('root')

if (container) {
  createRoot(container).render(
    <Providers>
      <FileIconProbe />
    </Providers>,
  )
}
