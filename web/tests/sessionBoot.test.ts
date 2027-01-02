import { describe, expect, it } from 'vitest'

import { PANEL_SIZE_KEYS, useSessionStore } from '../src/store/session'

// The screen the app opens on is the store's, not the strip's first entry: the
// Planner sits first on the bar and the app still boots on the WorkBench.
describe('the screen the app opens on', () => {
  it('boots on the WorkBench', () => {
    expect(useSessionStore.getState().activeView).toBe('workbench')
  })

  it('enumerates the Planner tree as one of the splitters it sizes', () => {
    expect(PANEL_SIZE_KEYS).toContain('plannerTree')
  })
})
