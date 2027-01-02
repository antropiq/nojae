/// <reference types="node" />

import { existsSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))

// Every scratch workspace this suite's specs create under the repo root. They are
// fixtures, not project files: the suite removes them at the start of a run and
// again at its end, so an interrupted run does not leave a tree behind and a later
// run starts from the same state a clean checkout has.
//
// It lists **this suite's** names only, and a spec that creates a folder adds its
// own. It deliberately does not carry the old suite's names: while both trees
// exist the two suites can run at the same time — on different ports, but on the
// same repo root — and tearing down a folder the other suite is working in would
// make an unrelated spec fail. That is also why the WorkBench specs' folders are
// spelled with their own suffix rather than reusing `e2e-ws-root`.
const SCRATCH_FOLDERS = [
  'e2e-ws-root-next',
  'e2e-two-tabs-a-next',
  'e2e-two-tabs-b-next',
  'e2e-wizard-next',
]

/**
 * Remove them, retrying while a handle is still closing — a connector or a
 * language server may outlive the last spec that used it.
 */
export async function removeScratchFolders(): Promise<void> {
  for (const name of SCRATCH_FOLDERS) {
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

/**
 * The run's own beginning: the scratch folders go **once**, here and not in a
 * spec's `beforeAll`.
 *
 * A worker is started again after a failing test, so a file-level hook runs a
 * second time in the middle of its own file. Deleting a folder there is worse
 * than useless: the workspace pool holds a folder in memory for the life of the
 * server, so a folder removed under it is never seeded again, and every later
 * test that waits for those files times out on a folder that cannot be repaired.
 */
export default async function globalSetup(): Promise<void> {
  await removeScratchFolders()
}
