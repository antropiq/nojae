// The provider tree: the QueryClient, the theme, and the boundary that keeps a
// render failure from taking the tab down with it.
//
// The mode is kept under the same key the pre-paint script reads, and its values
// ('light' | 'dark' | 'system') are the ones that script understands: one stored
// choice, one precedence, one attribute. The QueryClient's defaults — the retry
// rule — are in `query-client.ts`, next to the client they build.

import { Component, type ErrorInfo, type ReactNode, useState } from 'react'
import { CssBaseline, ThemeProvider } from '@mui/material'
import { QueryClientProvider } from '@tanstack/react-query'

import { createQueryClient } from './query-client'
import { theme } from './theme'
import { THEME_STORAGE_KEY } from './pre-paint'

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('unhandled render error', error, info.componentStack)
  }

  override render() {
    if (!this.state.error) return this.props.children
    return (
      <p data-testid="app-error" role="alert">
        The interface failed to render. Reload the tab.
      </p>
    )
  }
}

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(createQueryClient)

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider theme={theme} modeStorageKey={THEME_STORAGE_KEY}>
        <CssBaseline />
        <ErrorBoundary>{children}</ErrorBoundary>
      </ThemeProvider>
    </QueryClientProvider>
  )
}
