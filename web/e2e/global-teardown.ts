/// <reference types="node" />

import { existsSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))

// Every scratch workspace this suite's specs create under the repo root. They are
// fixtures, not project files: the teardown removes them after the whole suite, so
// an interrupted run does not leave a tree behind and a later run starts from the
// same state a clean checkout has. `e2e-ws-root` is kept between its file's tests
// on purpose (one admission seeds it, and a pool entry outlives a folder), so it
// is the last thing to go.
//
// It lists **this suite's** names only, and a spec that creates a folder adds its
// own. It deliberately does not carry the old suite's names: while both trees
// exist the two suites can run at the same time — on different ports, but on the
// same repo root — and tearing down a folder the other suite is working in would
// make an unrelated spec fail. That is also why the WorkBench specs' folders are
// spelled with their own suffix rather than reusing `e2e-ws-root`.
const SCRATCHES = [
  'e2e-ws-root-next',
  'e2e-two-tabs-a-next',
  'e2e-two-tabs-b-next',
  'e2e-wizard-next',
]

export default async function globalTeardown(): Promise<void> {
  for (const name of SCRATCHES) {
    const target = join(REPO_ROOT, name)
    for (let attempt = 0; attempt < 10; attempt += 1) {
      try {
        rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      } catch {
        // Still held while a handle closes; the next attempt retries.
      }
      if (!existsSync(target)) break
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
  }
}
