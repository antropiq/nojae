import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { SettingsDialog } from '../src/features/settings/SettingsDialog/SettingsDialog'
import { healthQuery } from '../src/shared/api/queries'
import { useSettingsStore } from '../src/store/settings'
import {
  healthBody,
  jsonResponse,
  resetSettings,
  stubSettingsRoutes,
  type RecordedCall,
} from './support/settings-harness'

// ---------------------------------------------------------------------------
// The Settings dialog's boot-flags section, mounted for real.
//
// The section reads `GET /api/health` and writes nothing: it is a read-out of the
// process, so the questions here are the three a read-out gets wrong —
//
//   * the flags the route answers are the flags on screen, verbatim, and a run's
//     TLS switch reads `on` or `off` rather than as a truthiness;
//   * the certificate's expiry warning appears **when it applies** and says the
//     boot's sentence, because the console that said it at boot is long gone by
//     the time a browser complains about a certificate;
//   * a failed health read says nothing here at all: the failure is the dialog's
//     band's, which reads the same cache entry.
//
// The row the warning lands in is reserved, so a poll that brings the sentence
// moves no frame — but that is geometry, and this suite asserts the sentence's
// presence and its meaning, never a box.
// ---------------------------------------------------------------------------

const LAN = '192.168.1.9'
const DUE = '2026-05-05'
/** The boot's own words, as the route spells them for a browser that cannot see the console. */
const THE_BOOT_SAID =
  `the certificate in .certs/ expires on ${DUE} (in 12 days). ` +
  'Delete the .certs folder and run again to create a new one.'

let calls: RecordedCall[] = []

function mountDialog(): void {
  render(
    <Providers>
      <SettingsDialog />
    </Providers>,
  )
  act(() => {
    useSettingsStore.getState().openDialog()
    useSettingsStore.getState().setSection('boot')
  })
}

/** Let the queued reads answer and the render that follows them land. */
async function flush(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })
}

/** The section's flag rows, as the option each names and the value it answers with. */
function flagRows(): [string, string][] {
  return [...document.querySelectorAll('[data-testid="boot-flag"]')].map((row) => [
    row.querySelector('code')?.textContent ?? '',
    row.querySelector('[data-testid="boot-flag-value"]')?.textContent ?? '',
  ])
}

function values(): Record<string, string> {
  return Object.fromEntries(flagRows())
}

function section(): HTMLElement {
  return document.querySelector('[data-testid="settings-boot"]') as HTMLElement
}

function warningText(): string {
  return document.querySelector('[data-testid="cert-expiry-warning"]')?.textContent ?? ''
}

function pointerText(): string {
  return document.querySelector('[data-testid="settings-boot-pointer"]')?.textContent ?? ''
}

function bandText(): string {
  return document.querySelector('[data-testid="settings-message"]')?.textContent ?? ''
}

function healthReads(): number {
  return calls.filter((call) => call.url.split('?')[0] === '/api/health').length
}

/** The section, over an installation this test owns, with one route stubbed. */
function answers(
  boot: Record<string, unknown> = {},
  certificate: Record<string, unknown> = {},
): void {
  calls = stubSettingsRoutes({
    health: () => Promise.resolve(jsonResponse(healthBody({ host: LAN, ...boot }, certificate))),
  })
}

/** The poll's own read, asked the way its interval asks it — and the render that
 * follows it landed, so the assertion is about the screen and not about the cache. */
async function repoll(): Promise<void> {
  const read = healthQuery()
  await act(async () => {
    await queryClient.fetchQuery(read)
    await vi.advanceTimersByTimeAsync(0)
  })
}

const unreachable = () => Promise.reject(new TypeError('Failed to fetch'))

beforeEach(() => {
  vi.useFakeTimers()
  resetSettings()
  answers()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the flags this run was started with, as the read answered them', () => {
  it('reads every flag the route answers, and none it does not', async () => {
    mountDialog()
    await flush()

    expect(Object.keys(values())).toEqual([
      '--host',
      '--llm-debug',
      '--network-max-retry',
      '--network-wait-for',
      '--last-sent-message-buffer',
      '--port',
      '--https',
    ])
    expect(values()).toMatchObject({
      '--host': LAN,
      '--llm-debug': 'off',
      '--network-max-retry': '3',
      '--network-wait-for': '10',
      '--last-sent-message-buffer': '200',
      '--port': '8001',
      '--https': 'off',
    })
    // The read is the section's one question, so one route answers all seven lines.
    expect(healthReads()).toBeGreaterThan(0)
  })

  it('shows the buffer cap the run was given, zero and all', async () => {
    mountDialog()
    await flush()
    expect(values()['--last-sent-message-buffer']).toBe('200')

    // A run booted with the feature off: the number is the run's own, so `0` is
    // shown as `0` and not as a switch's word.
    answers({ lastSentMessageBuffer: 0 })
    await repoll()

    expect(values()['--last-sent-message-buffer']).toBe('0')
  })

  it('shows the address it was given and its switch on', async () => {
    mountDialog()
    await flush()
    expect(values()['--https']).toBe('off')

    // A later read answers a run booted with the flag: the poll is how a screen
    // follows a process without a reload.
    answers({ https: true, port: 9137 })
    await repoll()

    expect(values()['--https']).toBe('on')
    expect(values()['--host']).toBe(LAN)
    expect(values()['--port']).toBe('9137')
  })

  it('is not a form: the section holds no control at all', async () => {
    mountDialog()
    await flush()

    // The flags stay read-only, and the restart that would start a new run is the
    // app bar's power button — this section owns no verb of its own.
    expect(section().querySelectorAll('input, select, textarea, button')).toHaveLength(0)
  })

  it('points at the app bar instead of holding the restart', async () => {
    mountDialog()
    await flush()

    // The section's reason for existing is that its rows are read-only *and* that
    // they can be changed — by booting again. Without the pointer it is seven numbers
    // with no way to change them.
    expect(pointerText()).not.toBe('')
  })
})

describe('the certificate the run serves with', () => {
  it('says nothing when there is no certificate warning', async () => {
    answers({ https: true })
    mountDialog()
    await flush()

    expect(warningText()).toBe('')
    // The section is the one it always was, flags and all, in the dialog's own frame.
    expect(flagRows()).toHaveLength(7)
    expect(document.querySelector('[data-testid="settings-band"]')).not.toBeNull()
  })

  it('says the boot’s sentence when the certificate expires inside the window', async () => {
    answers({ https: true })
    mountDialog()
    await flush()
    expect(warningText()).toBe('')

    // A run whose certificate is due: the read is polled, so the sentence arrives
    // while the dialog is open and the section answers the browser's question.
    answers({ https: true }, { expiresOn: DUE, daysLeft: 12, warning: THE_BOOT_SAID })
    await repoll()

    // Presence and meaning, not a whole-line comparison: the date and the count are
    // the route's, and what the section owes is that they reach the screen.
    expect(warningText()).toContain(DUE)
    expect(warningText()).toContain('12')
    expect(warningText()).toContain('.certs')
    // It is a fact of the section, not a message to the band.
    expect(bandText()).toBe('')
  })
})

describe('a health read that failed', () => {
  it('says nothing in this section — the failure is the band’s', async () => {
    calls = stubSettingsRoutes({ health: unreachable })
    mountDialog()
    // A read that never reached the server is tried again, so the retries run out.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000)
    })

    expect(flagRows()).toHaveLength(0)
    expect(warningText()).toBe('')
    expect(section()).not.toBeNull()
    // Two copies of one failure would be two sentences to keep in step, and the
    // band already reads the same cache entry.
    expect(bandText()).toContain('Network unavailable')
  })
})
