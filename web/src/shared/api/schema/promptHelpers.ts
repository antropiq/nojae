// The shape of `GET /api/prompt-helpers` — the bullets above the composer, and
// the two numbers the registration form enforces.
//
// A bullet is a row of the settings store, so it carries the id the three writes
// address it by. There is **no count rule** in this shape: `slots` is whatever the
// store holds, and an empty list is the answer for a user who deleted every bullet
// — it is never replaced by an invented set.
//
// `caps` is typed rather than an open record because it is the **only** source of
// the form's bounds: the character cap and the colour a new bullet starts with
// arrive here, and neither is spelled anywhere in the client. A read that answers
// no caps enforces no client-side cap, which is what the server still does.
//
// A write answers the whole new list and no caps: the read's stay, and the write's
// answer is merged onto them rather than replacing them.

import { z } from 'zod'

export const promptHelperRow = z.object({
  id: z.number(),
  /** The colour the user chose for this bullet — store data, never a theme role. */
  color: z.string(),
  content: z.string(),
})

/** The bounds the registration form enforces as the user types. */
export const promptHelperCaps = z.object({
  contentMaxChars: z.number(),
  defaultColor: z.string(),
})

export const promptHelpersPayload = z.object({
  slots: z.array(promptHelperRow),
  caps: promptHelperCaps.optional(),
})

/** What the three writes answer: the whole list as the store now holds it. */
export const promptHelperWritePayload = z.object({
  slots: z.array(promptHelperRow),
})

export type PromptHelperRow = z.infer<typeof promptHelperRow>
export type PromptHelperCaps = z.infer<typeof promptHelperCaps>
export type PromptHelpersPayload = z.infer<typeof promptHelpersPayload>
export type PromptHelperWritePayload = z.infer<typeof promptHelperWritePayload>
