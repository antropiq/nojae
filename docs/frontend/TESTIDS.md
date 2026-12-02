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
| `appbar-status-pill` | the busy state | Its accessible name is the state it shows (`idle` / `thinking` / `reasoning...` / `tool call` / `tool result` / `answering` / `Reconnecting` / `Batch`), so a name query is a moving target. The id is the handle, the name is the assertion. |
| `sound-toggle` | the session-sound switch | Its accessible name flips with the state it controls, and it is a pressed toggle: the id is the handle, `aria-pressed` and the name are the assertions. |
| `app-error` | the error boundary's line | The one thing that must be findable when the tree failed to render. |

The dev probes under `src/dev/` carry ids too (`font-probe-*`, `icon-probe-*`).
They are not app surface: they exist so a font or an icon face can be measured,
and their ids are named after the sample they hold.

## The dialogs and the tool panels

The same list for the surfaces the Settings, Agents and wizard tasks added, and
for the two tool panels the wizard's buttons live in. Every row below is an id a
spec or a component suite **names** — the rest of what those components publish
is listed after the table, and the difference is the point of the sweep.

| Id | Element | Why role + name is not enough |
|---|---|---|
| `settings-close`, `settings-message` | the Settings card's exit and its one line | The message is the only place the card speaks, and its text and role are the rules module's answer — a text query would match the field labels beside it. |
| `settings-section-<id>` | its section tabs | The tab list is the card's own navigation; a suite enumerates the tabs by the prefix and asserts their labels, so the copy stays under test. |
| `connection-tree-caption`, `tree-server-name`, `tree-server-disclosure`, `tree-server-models`, `tree-model-name` | the server/model tree | One row per server and per model, so a name query is ambiguous by construction; the disclosure's accessible name is state-dependent. |
| `servers-add`, `servers-delete`, `servers-confirm-delete` | the tree's toolbar | The suite asserts the confirmation pair is **absent** until it means something, which a name query cannot express. |
| `server-name`, `server-url` | the server form | Fields whose label is a word (`Name`) the rest of the dialog also uses. |
| `hub-activate` | the MCP/LSP activation rows | One switch per declared entry, and its name is the entry's id — data, not a word the app owns. |
| `agents-dialog`, `agents-title`, `agents-heading`, `agents-band`, `agents-message`, `agents-close`, `agents-backdrop` | the Agents card | The card's name is the thing under test (`Agents` in every state), and the message line is the only place it says anything. The backdrop is the gesture `Close` shares, and it is a named slot rather than a Material class. |
| `agents-nav`, `agents-row`, `agents-section` | the list and its forms | One row and one form per agent, so both are ambiguous by name. `agents-section` also carries `data-section-key` / `data-shown`, which is how "the form the user is looking at" is read when every form stays in the DOM. |
| `agents-toolbar`, `agents-slot`, `agents-toolbar-space`, `agents-add`, `agents-delete`, `agents-cancel-delete`, `agents-confirm-delete` | the toolbar of verbs | The slots are fixed boxes that hold a button or nothing; the specs reach the verbs by name and the suite reaches them by id, which is how it counts the toolbar's four buttons while a delete is pending. |
| `agents-fields-row`, `agents-label`, `agents-id`, `agents-max-iterations`, `agents-persona`, `agents-persona-count`, `agents-switches`, `agents-mcp-switch`, `agents-lsp-switch`, `agents-model`, `agents-model-line` | the form's fields and their two bands | The id field exists only while an agent is new, so its **absence** is an assertion. The counter and the model line carry no name. |
| `wizard-dialog`, `wizard-title`, `wizard-backdrop`, `wizard-close`, `wizard-continue`, `wizard-retry`, `wizard-message`, `wizard-waiting`, `wizard-header` | the wizard card | One dialog for both families; its header line, its in-flight line and its one message are all nameless text. |
| `wizard-candidates`, `wizard-candidate`, `wizard-candidate-name`, `wizard-candidate-line` | page 1's list | One row per candidate, and the row's name is catalogue data. |
| `wizard-page-prepare`, `wizard-member`, `wizard-readiness`, `wizard-install-line`, `wizard-hand-over`, `wizard-platform-lines`, `wizard-verdict`, `wizard-notes`, `wizard-decisions` | page 2 | The readiness pair and the install line are the server's words, and the block is text, not a control. |
| `wizard-page-apply`, `wizard-snippet`, `wizard-primary`, `wizard-copy`, `wizard-warning`, `wizard-path`, `wizard-missing`, `wizard-restart` | page 3 | The snippet is a `<pre>` with no name, the path is a code element, and the restart is a **sentence** — the wizard owns no restart control, and a spec asserts that absence. |
| `mcp-panel`, `lsp-panel`, `mcp-panel-title`, `lsp-panel-title`, `mcp-panel-empty`, `lsp-panel-empty` | the two tool panels | `HubPanel` draws both from the kind's prefix, so the pair is spelled once. The panels are named landmarks, but the empty line is not. |
| `mcp-setup`, `lsp-setup`, `mcp-restart`, `lsp-restart` | the panels' head buttons | The entry button's accessible name **is** its state (`Set me up!` live, the refusal inert), so a name query is a moving target: the id is the handle and the name is the assertion. |
| `mcp-row-<id>`, `lsp-row-<id>`, `mcp-switch-<id>`, `lsp-switch-<id>`, `lsp-status-<id>` | one declared entry | The id is the entry's own, and the row's tooltip is the reason it answers nothing. |
| `composer-agent-edit`, `composer-agent-warning` | the pencil and the gate | The pencil's name never changes, but the warning's name **is** the no-model sentence the Send button also carries — the two are compared against each other, so both need a stable handle. |
| `composer-memory-bullets`, `composer-actions-left`, `composer-actions-right` | the composer's row | The bullets are one button per stored row, and the two groups are the boxes the row's order is measured against. |

## Sweep result: ids no test names

The Phase 4 sweep compared every id these components publish against every id a
spec or a component suite names. These have no test behind them, so they are not
contracts yet:

* the Settings card's own frame — `settings-dialog`, `settings-title`,
  `settings-message-action`, `settings-servers`, `settings-boot`, `boot-flag`,
  `boot-flag-value`, `boot-flags-note`;
* the connection tree's containers — `connection-tree`, `tree-server`,
  `tree-server-count`, and the toolbar's `servers-cancel-delete`;
* the whole detail column except the two server fields — `connection-detail`,
  `detail-tabs`, `detail-empty`, `server-page`, `model-settings-page`,
  `model-prompt-page`, `model-vision`, `model-name`, `model-sys-prompt`,
  `server-api-key`, `api-key-toggle`, `model-listing`, `model-listing-row`,
  `model-listing-name`, `model-listing-add`, `servers-fetch-models`, `hub-row`;
  the fields are reached by their labels and the listing by its rows;
* `wizard-install` (the band around the readiness pair — its two children are
  named, the band is not) and `mcp-panel-error` / `lsp-panel-error` /
  `mcp-status-<id>` (the LSP side of the last two **is** named, the MCP side is
  not, which is an asymmetry rather than a decision).

They are **left in place**, not deleted: each is a plausible handle for the
behaviour its component owns, and removing one is a design decision that belongs
with whoever writes the test that would have used it. What the list is for is the
next change — an id here can be renamed at no cost, and adding a test is what
makes it a contract.

## Not a licence to spray

A testid is only worth adding where a spec will act on the element or assert
about it. Markup that a role query already reaches gets no attribute, and an id
that no test uses is dead weight that still has to be renamed by hand.
