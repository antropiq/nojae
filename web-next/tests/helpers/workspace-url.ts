// The suite's own spelling of the workspace field.
//
// Every workspace-scoped request the client makes carries this tab's folder, and the
// one function that spells it is `withWorkspace`. A route stub that matched a
// hand-written `?workspace=…` would be a second spelling of the field inside the
// suite — the same drift the lint rule refuses in `src/` — so a stub asks this helper
// instead: `withWorkspace(url)` builds the URL a call site produces, and
// `withoutWorkspace(url)` reads a recorded call back to the route it hit.
//
// `pointTabAt(root)` is the other half: the field travels only when the tab *has* a
// folder, so a suite that wants to see it must say so.

import { withWorkspace } from '../../src/shared/api/client'
import { useWorkspaceStore } from '../../src/store/workspace'

export { withWorkspace }

const TEST_WORKSPACE = '/w/tab-workspace'

/** Put this tab on `root`, and answer with the folder it now names. */
export function pointTabAt(root = TEST_WORKSPACE): string {
  useWorkspaceStore.setState({ workspace: root, field: root, booted: true })
  return root
}

/** A tab that has not resolved its folder yet: the requests it makes name none. */
export function clearTabWorkspace(): void {
  useWorkspaceStore.setState({ workspace: '', field: '', booted: false })
}

/** The URL as the call site built it, minus the query — the route it hit. */
export function routeOf(url: unknown): string {
  return String(url).split('?')[0] ?? ''
}

/** The URL as the call site built it, minus the workspace field. */
export function withoutWorkspace(url: unknown): string {
  const text = String(url)
  const [base, search = ''] = text.split('?')
  const kept = search
    .split('&')
    .filter((pair) => pair && !pair.startsWith('workspace='))
    .join('&')
  return kept ? `${base}?${kept}` : (base ?? '')
}

/** The folder a recorded call named, or '' when it named none. */
export function workspaceOf(url: unknown): string {
  const search = String(url).split('?')[1] ?? ''
  for (const pair of search.split('&')) {
    if (pair.startsWith('workspace=')) {
      return decodeURIComponent(pair.slice('workspace='.length))
    }
  }
  return ''
}
