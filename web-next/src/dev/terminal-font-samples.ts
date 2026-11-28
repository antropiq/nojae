// The two things the terminal font probe is checking, kept apart from the
// component so the probe page can hot-reload.

// The stack the terminal pane uses: the plain family first, so Latin never
// falls through to the Nerd face.
export const TERMINAL_FONT_STACK =
  "'JetBrains Mono', 'JetBrains Mono Nerd', ui-monospace, SFMono-Regular, monospace"

// One sample per range of the face's `unicode-range`. Code points are written as
// numbers, not as string literals: no private-use character may appear as text
// in `src/` outside the terminal's font stack.
//
// The arrows line draws boxes, not glyphs: the shipped subset holds nothing in
// U+2B80-2B83. That gap is reported in the root bugs.md, and the line stays so
// the gap stays visible.
export const PUA_SAMPLES = [
  {
    id: 'arrows',
    label: 'U+2B80-2B83 box-drawing arrows',
    points: [0x2b80, 0x2b81, 0x2b82, 0x2b83],
  },
  {
    id: 'powerline',
    label: 'U+E0A0-E0FF Powerline',
    points: [0xe0a0, 0xe0b0, 0xe0b1, 0xe0b2, 0xe0b3],
  },
  {
    id: 'octicons',
    label: 'U+E700-E7C0 Octicons',
    points: [0xe704, 0xe71e, 0xe76d, 0xe7b1, 0xe7c0],
  },
  {
    id: 'awesome',
    label: 'U+F000-F2FF Font Awesome',
    points: [0xf016, 0xf053, 0xf065, 0xf06e, 0xf070],
  },
]
