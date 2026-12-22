import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fakeXterm } from './support/terminal-harness'

// The xterm classes are replaced before the module loads: a real emulator needs a
// browser (it measures its grid and draws into a canvas), and none of this file is
// about it. What is checked here is the pane's own half of the resize contract.
vi.mock('@xterm/xterm', () => fakeXterm.modules.xterm)
vi.mock('@xterm/addon-fit', () => fakeXterm.modules.fit)
vi.mock('@xterm/addon-web-links', () => fakeXterm.modules.links)

import {
  fitTerminalGrid,
  mountTerminalGrid,
  type Emulator,
} from '../src/features/editor/terminal/terminal-grid'
import { TERM_HOST_CLASS } from '../src/features/editor/terminal/terminal-surface'
import { EditorTerminal, TERMINAL_BODY_ID } from '../src/features/editor/terminal/EditorTerminal'
import { Providers } from '../src/app/providers'
import { useSessionStore } from '../src/store/session'
import { useTerminalStore } from '../src/store/terminal'
import { useWorkspaceStore } from '../src/store/workspace'
import { act, cleanup, render, screen } from '@testing-library/react'
import { createElement } from 'react'

// ---------------------------------------------------------------------------
// The terminal's row is the one the horizontal splitter owns, so the host the grid is
// mounted into has to give up room to that row and never the other way round.
//
//   * the host's box is what its row gives it: a flex item's own minimum must never be
//     the grid painted inside it, or the row the bar hands the pane cannot be smaller
//     than that grid and the drag lands on nothing — the bug this layout is written
//     against;
//   * a host with **no layout** (the view is hidden, never unmounted) is left alone:
//     fitting it computes 0 rows and the emulator paints a blank grid;
//   * a host that **did** take the size hands it over, so the PTY is told and the shell
//     redraws at the new row count.
// ---------------------------------------------------------------------------

/** A host with a laid-out box, which jsdom cannot compute — the two numbers `fit()`
 * measures are what it reports. */
function hostWith(box: { width: number; height: number }): HTMLElement {
  const host = document.createElement('div')
  host.className = TERM_HOST_CLASS
  Object.defineProperties(host, {
    clientWidth: { value: box.width },
    clientHeight: { value: box.height },
  })
  document.body.appendChild(host)
  return host
}

/** A socket that answers nothing: the pane opens one on mount, and this file is not
 * about what it says. */
class StubSocket {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSED = 3
  readyState = StubSocket.OPEN
  onopen: (() => void) | null = null
  onmessage: (() => void) | null = null
  onerror: (() => void) | null = null
  onclose: (() => void) | null = null
  send() {}
  close() {
    this.readyState = StubSocket.CLOSED
  }
}

class NoopObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

let host: HTMLElement
let term: Emulator
let fit: { fit: () => void }
const resized: number[][] = []

beforeEach(() => {
  fakeXterm.reset()
  resized.length = 0
  host = hostWith({ width: 0, height: 0 })
})

afterEach(() => {
  cleanup()
  host.remove()
  fakeXterm.reset()
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

describe('the host the grid is mounted into', () => {
  it('mounts the emulator and its fitter into it', async () => {
    const grid = await mountTerminalGrid(host)
    term = grid.term
    fit = grid.fit

    // The emulator draws into the host, and hands its addons over for the pane to keep.
    expect(term.element?.parentElement).toBe(host)
    expect(term.options).toHaveProperty('theme')
    expect(typeof fit.fit).toBe('function')
  })

  it("leaves the whole of the host's width to the grid", async () => {
    const grid = await mountTerminalGrid(host)

    // The fitter takes a gutter for the overview ruler even where none is drawn. With
    // the ruler off, that gutter is room the grid never uses, and the grid stops short
    // of the host instead of filling it.
    expect(grid.term.options.overviewRuler).toMatchObject({ width: 0 })
  })

  it('leaves a host with no layout alone, rather than fitting a blank grid', () => {
    const pushed = [...resized]
    expect(fitTerminalGrid(host, term, fit, (cols, rows) => resized.push([cols, rows]))).toBe(false)
    expect(resized).toEqual(pushed)
  })

  it('hands the measured grid over, so the shell redraws at the new size', () => {
    host = hostWith({ width: 640, height: 480 })

    const measured = fitTerminalGrid(host, term, fit, (cols, rows) => resized.push([cols, rows]))

    expect(measured).toBe(true)
    expect(resized).toEqual([[term.cols, term.rows]])
  })

  it('survives a fit racing a teardown', () => {
    host = hostWith({ width: 640, height: 480 })
    const broken = {
      fit: () => {
        throw new Error('disposed')
      },
    }

    expect(fitTerminalGrid(host, term, broken, (cols, rows) => resized.push([cols, rows]))).toBe(
      false,
    )
    expect(resized).toEqual([])
  })
})

describe('the pane it is mounted by', () => {
  it('lays the body and the host out so the row the splitter owns can shrink them', async () => {
    vi.stubGlobal('ResizeObserver', NoopObserver)
    vi.stubGlobal('WebSocket', StubSocket)
    useTerminalStore.setState({ status: 'idle', message: '', cwd: '', pid: null })
    useWorkspaceStore.setState({ workspace: '/w/demo', booted: true })
    useSessionStore.setState({ activeView: 'editor', terminalCollapsed: false, panelSizes: {} })

    await act(async () => {
      render(
        createElement(Providers, null, createElement(EditorTerminal)),
      )
    })

    const body = screen.getByTestId(TERMINAL_BODY_ID)
    expect(getComputedStyle(body).minHeight).toBe('0px')
    expect(getComputedStyle(screen.getByTestId('terminal-host')).minHeight).toBe('0px')
    expect(getComputedStyle(screen.getByTestId('terminal-host')).overflow).toBe('hidden')
  })
})
