/// <reference types="node" />

import { removeScratchFolders } from './scratch-folders'

// The suite's end: the scratch folders go once every spec has let go of them.
// `./scratch-folders` owns the names and the removal, so the run's beginning and
// its end cannot drift apart.
export default async function globalTeardown(): Promise<void> {
  await removeScratchFolders()
}
