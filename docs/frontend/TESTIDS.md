# `data-testid` — the convention

The e2e specs are the non-regression gate for the rewrite, and they survive it
only if they reach the DOM through names that a restyling cannot delete. A
`data-testid` is that hook: it is a **contract with the specs**, not a debugging
aid.

Shape: `<feature>-<role>[-<qualifier>]`, kebab-case, on the element the user acts
on or the element whose state is asserted.

```tsx
<button data-testid="composer-send" …>
<button data-testid="composer-stage" …>
<div  data-testid="composer-staged-strip" …>
<li  data-testid="staged-message-2" …>        // ordinal qualifier
<button data-testid="tree-rename" …>
<div  data-testid="statusbar-problems" …>
<button data-testid="terminal-fold" …>
```

## The four rules

1. **Names describe the user's word, not the implementation.** The button is
   labelled *Stage* in the UI, so the id says `composer-stage`, never
   `btn-stage-3`. This is what lets an id survive a component split.
2. **Never a Material class.** No `.MuiButton-root`, no generated `Mui-` id, in a
   testid or in a selector. MUI's class names are internal API and move between
   minor versions. A Material class in a spec's selector is a review reject.
3. **Prefer role + name; add a testid only where that is ambiguous.** A dialog
   with one *Save* button needs no testid; a row list with one *Save* per row
   does. Most markup carries no testid at all.
4. **Renaming an id means editing the specs in the same change.** That is the
   point: the rename becomes visible instead of silently turning an assertion
   into a no-op.

Unit tests use the same names as the e2e specs, so a component's Testing Library
queries and its spec cannot drift apart.

## Where a testid earns its place

The shell's ids, and the reason each one exists — the reason is what to check
before adding another:

| Id | Element | Why role + name is not enough |
|---|---|---|
| `appbar` | the bar itself | The bar is the container a spec scopes its queries to, and the `banner` landmark carries no name. |
| `tab-workbench`, `tab-editor` | the two screen controls | `getByRole('tab', { name: 'Editor' })` reaches them. The id is kept because the **label is the thing under test** — a spec asserts the label and clicks by id, so renaming the copy is a visible change instead of a spec that quietly stops matching. |
| `theme-toggle` | the colour-scheme control | Its accessible name changes with the state it controls (`Switch to dark theme` / `Switch to light theme`), so a name query is fragile. The id is the handle; the name is the assertion. |
| `connection-indicator` | the health pill | Its accessible name is the state it shows (`Connected` / `Disconnected`), so a name query is a moving target. The id is the handle, the name is the assertion. |
| `workbench-view`, `editor-view` | the two screens | Both must be in the DOM while one is hidden. "Present but not visible" cannot be expressed through a visibility-bearing role query, so the id is the handle and the visibility is asserted separately. |
| `appbar-brand-line` | the line under the brand | It holds one of three sentences (the store's, the bar's own, or the running model's), and its absence is an assertion. A text query would match the brand name next to it. |
| `appbar-location-field`, `appbar-location-set`, `appbar-location-note` | the working location | The field's accessible name is "Working location" and the button's is "Set" — too generic to reach unambiguously once the composer and the dialogs are in the tree, and the note has no name at all. |
| `appbar-status-pill` | the busy state | Its accessible name is the state it shows (`idle` / `thinking` / `Batch`), so a name query is a moving target. The id is the handle, the name is the assertion. |
| `sound-toggle` | the session-sound switch | Its accessible name flips with the state it controls, and it is a pressed toggle: the id is the handle, `aria-pressed` and the name are the assertions. |
| `app-error` | the error boundary's line | The one thing that must be findable when the tree failed to render. |

The dev probes under `src/dev/` carry ids too (`font-probe-*`, `icon-probe-*`).
They are not app surface: they exist so a font or an icon face can be measured,
and their ids are named after the sample they hold.

## Not a licence to spray

A testid is only worth adding where a spec will act on the element or assert
about it. Markup that a role query already reaches gets no attribute, and an id
that no test uses is dead weight that still has to be renamed by hand.
