// The shape of `GET /api/sent-messages` — this workspace's buffer of sent
// messages.
//
// The backend declares no `response_model`, so this module *is* the contract for
// the route, written from what `src/api/routes/recall.py` answers.
//
// `entries` is **oldest first**, the order the buffer is defined in: the walk
// indexes from the end, and the wire does not reverse it. A workspace nothing
// was recorded into — and a run booted with the feature off — both answer an
// empty list, so there is no flag here saying which of the two it was.
//
// Text only. An entry is what the user typed; no image, no agent and no
// timestamp travels, and nothing here reaches a model.

import { z } from 'zod'

export const sentMessagesPayload = z.object({
  entries: z.array(z.string()),
})

export type SentMessagesPayload = z.infer<typeof sentMessagesPayload>
