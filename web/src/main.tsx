import { createRoot } from 'react-dom/client'
import { App } from './app/App'
import { Providers } from './app/providers'

import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/inter/700.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import 'katex/dist/katex.min.css'

// The terminal's Nerd face, the only one in the app. It is imported here and
// not from the theme: the face is `unicode-range`-gated, so it costs nothing
// until the terminal draws a private-use glyph.
import './fonts/nerd-fonts.css'

const container = document.getElementById('root')

if (container) {
  createRoot(container).render(
    <Providers>
      <App />
    </Providers>,
  )
}
