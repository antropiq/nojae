// The `@xterm/*` stand-in the Editor's jsdom suites mount against, and the socket
// stand-in the terminal's suites drive.
//
// A real xterm cannot be mounted in jsdom (it measures its grid and draws into a
// canvas), so what a suite here can assert is the *pane's* decisions: that one mount
// creates one emulator, that a remount creates no second one, what the pane asks of
// the fit addon, and which frames the store sends. What xterm itself renders is the
// e2e layer's.
//
// The semantics that matter are reproduced rather than stubbed away:
//
//   * `loadAddon` calls the addon's `activate(terminal)`, which is how the real fit
//     addon learns which terminal to measure;
//   * `fit()` writes `cols`/`rows` onto the terminal — that pair is what the
//     `resize` frame carries;
//   * `reset()` clears the recorded output, which is what a New session owes the
//     user before the new shell prints;
//   * a socket closed on purpose reports `CLOSED`, so "the old socket went away" is
//     an assertion about state, not about a call count.

export interface FakeTerminal {
  options: Record<string, unknown>
  element: HTMLElement | undefined
  cols: number
  rows: number
  opened: boolean
  disposed: boolean
  resets: number
  written: string[]
  dataListeners: ((data: string) => void)[]
  keyHandler: ((event: KeyboardEvent) => boolean) | null
  addons: unknown[]
  open: (host: HTMLElement) => void
  write: (data: string) => void
  reset: () => void
  dispose: () => void
  onData: (listener: (data: string) => void) => void
  attachCustomKeyEventHandler: (handler: (event: KeyboardEvent) => boolean) => void
  loadAddon: (addon: unknown) => void
  /** A keystroke, as xterm would hand it over. */
  type: (data: string) => void
}

export interface FakeFit {
  calls: number
  fit: () => void
}

export interface FakeXtermState {
  terminals: FakeTerminal[]
  fits: FakeFit[]
  tooltips: unknown[]
  /** Which of the three packages this file's mount actually pulled in. */
  imports: string[]
}

export function createFakeXterm() {
  const state: FakeXtermState = { terminals: [], fits: [], tooltips: [], imports: [] }

  class FakeTerminal implements FakeTerminal {
    options: Record<string, unknown>
    element: HTMLElement | undefined
    cols = 80
    rows = 24
    opened = false
    disposed = false
    resets = 0
    written: string[] = []
    dataListeners: ((data: string) => void)[] = []
    keyHandler: ((event: KeyboardEvent) => boolean) | null = null
    addons: unknown[] = []

    constructor(options: Record<string, unknown>) {
      this.options = options ?? {}
      state.terminals.push(this)
    }

    open(host: HTMLElement) {
      this.opened = true
      // xterm builds its own DOM inside the host; the pane only needs the element to
      // exist, for the link tooltip to be positioned in it.
      const el = document.createElement('div')
      el.className = 'xterm'
      host.appendChild(el)
      this.element = el
    }

    write(data: string) {
      this.written.push(data)
    }

    reset() {
      this.resets += 1
      this.written.length = 0
    }

    dispose() {
      this.disposed = true
    }

    onData(listener: (data: string) => void) {
      this.dataListeners.push(listener)
    }

    attachCustomKeyEventHandler(handler: (event: KeyboardEvent) => boolean) {
      this.keyHandler = handler
    }

    loadAddon(addon: unknown) {
      this.addons.push(addon)
      // The real contract: an addon is handed the terminal it serves.
      ;(addon as { activate?: (term: FakeTerminal) => void })?.activate?.(this)
    }

    type(data: string) {
      for (const listener of this.dataListeners) listener(data)
    }
  }

  class FakeFitAddon implements FakeFit {
    calls = 0
    private term: FakeTerminal | null = null

    constructor() {
      state.fits.push(this)
      state.imports.push('@xterm/addon-fit')
    }

    activate(term: FakeTerminal) {
      this.term = term
    }

    dispose() {}

    fit() {
      this.calls += 1
      if (!this.term) throw new Error('fit() before the addon was loaded')
      // Whatever "it fitted something" means for a grid: the pane sends this pair.
      this.term.cols = 80
      this.term.rows = 24
    }
  }

  class FakeWebLinksAddon {
    constructor(handler: unknown, tooltip: unknown) {
      state.imports.push('@xterm/addon-web-links')
      state.tooltips.push(tooltip)
      void handler
    }
    activate() {}
    dispose() {}
  }

  return {
    state,
    reset() {
      state.terminals.length = 0
      state.fits.length = 0
      state.tooltips.length = 0
      state.imports.length = 0
    },
    modules: {
      xterm: { Terminal: FakeTerminal },
      fit: { FitAddon: FakeFitAddon },
      links: { WebLinksAddon: FakeWebLinksAddon },
    },
  }
}

/** One fake per test file: `vi.mock`'s factory runs before the file's imports. */
export const fakeXterm = createFakeXterm()

// -- the socket ---------------------------------------------------------------

export const SOCKET_CONNECTING = 0
export const SOCKET_OPEN = 1
export const SOCKET_CLOSED = 3

export interface FakeSocket {
  url: string
  /** The constructor's options bag, as `terminal-socket.ts` passes it. */
  options: unknown
  sent: string[]
  readyState: number
  onopen: (() => void) | null
  onmessage: ((event: { data: string }) => void) | null
  onerror: (() => void) | null
  onclose: ((event: { code: number; reason: string }) => void) | null
  send: (data: string) => void
  close: () => void
  /** The server's `open` frame, which is where the pane's cwd comes from. */
  announceOpen: (cwd: string, pid?: number) => void
  /** Any frame, as the server would send it. */
  frame: (frame: unknown) => void
  /** The frames this socket was asked to send, parsed. */
  frames: () => Record<string, unknown>[]
}

export function createFakeSocket() {
  const opened: FakeSocket[] = []

  class Socket implements FakeSocket {
    static CONNECTING = SOCKET_CONNECTING
    static OPEN = SOCKET_OPEN
    static CLOSED = SOCKET_CLOSED

    url: string
    options: unknown
    sent: string[] = []
    readyState = SOCKET_OPEN
    onopen: (() => void) | null = null
    onmessage: ((event: { data: string }) => void) | null = null
    onerror: (() => void) | null = null
    onclose: ((event: { code: number; reason: string }) => void) | null = null

    constructor(url: string, _protocols?: unknown, options?: unknown) {
      this.url = url
      this.options = options
      opened.push(this)
    }

    send(data: string) {
      this.sent.push(data)
    }

    close() {
      this.readyState = SOCKET_CLOSED
    }

    /** The server's `open` frame, which is where the pane's cwd comes from. */
    announceOpen(cwd: string, pid = 4242) {
      this.frame({ type: 'open', pid, cwd, shell: '/bin/sh' })
    }

    frame(frame: unknown) {
      this.onmessage?.({ data: JSON.stringify(frame) })
    }

    frames(): Record<string, unknown>[] {
      return this.sent.map((text) => JSON.parse(text) as Record<string, unknown>)
    }
  }

  return {
    class: Socket,
    opened,
    last(): FakeSocket {
      const socket = opened[opened.length - 1]
      if (!socket) throw new Error('no socket was opened')
      return socket
    },
    reset() {
      opened.length = 0
    },
  }
}
