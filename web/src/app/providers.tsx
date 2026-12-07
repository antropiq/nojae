// The provider tree: the QueryClient, the theme, and the boundary that keeps a
// render failure from taking the tab down with it.
//
// The mode is kept under the same key the pre-paint script reads, and its values
// ('light' | 'dark' | 'system') are the ones that script understands: one stored
// choice, one precedence, one attribute. The QueryClient's defaults — the retry
// rule — are in `query-client.ts`, next to the client they build.

import { Component, type ErrorInfo, type ReactNode } from 'react'
import { CssBaseline, ThemeProvider } from '@mui/material'
import { QueryClientProvider } from '@tanstack/react-query'
import { I18nextProvider } from 'react-i18next'

import { i18n, useTranslation } from '../shared/i18n'
import { queryClient } from './query-client'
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
    return <ErrorSentence />
  }
}

/** The boundary's one visible sentence, through the catalogue. */
function ErrorSentence() {
  const { t } = useTranslation()
  return (
    <p data-testid="app-error" role="alert">
      {t('shared.errorBoundary')}
    </p>
  )
}

export function Providers({ children }: { children: ReactNode }) {
  return (
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider theme={theme} modeStorageKey={THEME_STORAGE_KEY}>
          <CssBaseline />
          <ErrorBoundary>{children}</ErrorBoundary>
        </ThemeProvider>
      </QueryClientProvider>
    </I18nextProvider>
  )
}
