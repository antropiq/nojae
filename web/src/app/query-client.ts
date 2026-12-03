// The QueryClient and its defaults: the retry rule, written once.
//
// The browser retries a request that never got an answer, and never one the
// server answered. The second half of that sentence is a product rule. The retry
// budget that matters (`--network-max-retry`) sits between the server and the
// model endpoint, and the `reconnecting` frame is how the UI learns it is being
// spent. A frontend retry on top of it doubles the budget and corrupts a batch
// lot's outcome accounting, which reads the turn's terminal frame to decide
// whether a task finished.

import { QueryClient } from '@tanstack/react-query'

import { shouldRetryFailure, transportRetryDelay } from '../shared/api/client'

/**
 * The app's one cache.
 *
 * A store slice that changes what a group of reads is about has to reach this
 * instance: invalidating a copy would leave the answers the components are
 * rendering exactly as stale as they were. `createQueryClient` stays exported so
 * a test can build its own client with its own waits.
 */
export const queryClient = createQueryClient()

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // The failure kind decides, not the attempt count: a transport failure
        // is tried again with the same backoff the client uses on its own reads,
        // and an endpoint refusal — or a body that broke its schema — reaches the
        // caller on the first attempt.
        retry: shouldRetryFailure,
        retryDelay: transportRetryDelay,
        // A local, single-user app on a private network: coming back to the tab
        // is not a reason to re-read the server.
        refetchOnWindowFocus: false,
      },
      mutations: {
        // A write is sent once. A POST that timed out in transit may already
        // have been applied, and re-sending it duplicates the write.
        retry: false,
      },
    },
  })
}
