import { Component, type ErrorInfo, type ReactNode, useState } from 'react'
import { CssBaseline, ThemeProvider } from '@mui/material'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

import { theme } from './theme'
import { THEME_STORAGE_KEY } from './pre-paint'

// The mode is kept under the same key the pre-paint script reads, and its
// values ('light' | 'dark' | 'system') are the ones that script understands:
// one stored choice, one precedence, one attribute.

// Retry policy is a product rule, not a library default, so the client is
// created once, here, where that rule can be written.
function createQueryClient() {
  return new QueryClient()
}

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
