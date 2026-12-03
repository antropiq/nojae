// The terminal's font stack, in one place.
//
// The pane is created with it and the dev probe checks it, so the two cannot
// drift: the stack is the reason the Nerd face is a *fallback* rather than the
// face Latin is drawn in. The plain family comes first, and the Nerd face beside
// it is `unicode-range`-gated to the blocks a job-controlling shell prompt emits,
// so nothing is fetched until a private-use glyph is actually drawn.
//
// This is the only Nerd face in the app (decision 3), and the only place its
// family is named.
export const TERMINAL_FONT_STACK =
  "'JetBrains Mono', 'JetBrains Mono Nerd', ui-monospace, SFMono-Regular, monospace"
