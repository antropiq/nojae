import { createRoot } from 'react-dom/client'

import { Providers } from '../app/providers'
import { TerminalFontProbe } from './terminal-font-probe'

import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/700.css'
import '../fonts/nerd-fonts.css'

// Dev-only entry, reached from `terminal-font-probe.html`. It is not linked from
// the app and not an input of `vite build`, so the shipped bundle never sees it.
const container = document.getElementById('root')

if (container) {
  createRoot(container).render(
    <Providers>
      <TerminalFontProbe />
    </Providers>,
  )
}
