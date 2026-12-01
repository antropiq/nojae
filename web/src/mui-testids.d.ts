// A `data-testid` is a contract with the specs (docs/frontend/TESTIDS.md), so it
// has to survive the type-check as well as the render. MUI's slot props reject
// arbitrary `data-*` keys by design; this is the package's own opt-in for the
// keys an app wants declared, and it is scoped to the one key the convention
// uses — a loose `data-${string}` index signature would let a typo through.

declare module '@mui/utils/types' {
  interface DataAttributesOverrides {
    'data-testid'?: string
  }
}

// The input slots are typed by their own override interfaces rather than through
// `DataAttributesOverrides`, so the same key is declared there as well.
declare module '@mui/material/InputBase' {
  interface InputBaseComponentsPropsOverrides {
    'data-testid'?: string
  }
}

export {}
