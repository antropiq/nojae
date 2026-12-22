// The shape of `POST /api/prompt-enhance` — the composer's magic stick.
//
// One ask, one answer, and the answer is the **new draft**: `text` is the
// rewritten message, and it only means anything when `outcome` is `ok`. A `failed`
// answer carries `sentence` — the endpoint's own words, or the reason there is
// nothing to read — and an empty `text`, so a failure can never reach the field.
//
// `translated` echoes the ask the click made (Shift held), which is the whole of
// what the client needs to describe the answer it got back.

import { z } from 'zod'

export const promptEnhancePayload = z.object({
  outcome: z.enum(['ok', 'failed']),
  text: z.string(),
  sentence: z.string().nullable(),
  translated: z.boolean(),
})

export type PromptEnhancePayload = z.infer<typeof promptEnhancePayload>
