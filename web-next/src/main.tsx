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

const container = document.getElementById('root')

if (container) {
  createRoot(container).render(
    <Providers>
      <App />
    </Providers>,
  )
}
