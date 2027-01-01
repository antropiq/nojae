import { createRoot } from 'react-dom/client'
import { App } from './app/App'
import { Providers } from './app/providers'
import { bootstrapLanguage } from './store/language'

import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/inter/700.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import 'katex/dist/katex.min.css'

// The token colours for fenced code blocks in the rendered markdown. They read
// the palette variables, so both schemes are carried by this one file.
import './app/theme/hljs.css'

// The grid for rendered markdown tables. It reads the palette variables too,
// and every rule hangs off the table wrapper class, so no other table moves.
import './app/theme/markdown-tables.css'

// The terminal's Nerd face, the only one in the app. It is imported here and
// not from the theme: the face is `unicode-range`-gated, so it costs nothing
// until the terminal draws a private-use glyph.
import './fonts/nerd-fonts.css'

const container = document.getElementById('root')

if (container) {
  // The language is resolved and applied **before** the first render, so there is
  // no flash of the wrong language and nothing snapshots English at import. The
  // wait is bounded: a backend that never answers costs at most the boot budget,
  // and `bootstrapLanguage` never rejects, so the app always draws.
  void bootstrapLanguage().then(() => {
    createRoot(container).render(
      <Providers>
        <App />
      </Providers>,
    )
  })
}
