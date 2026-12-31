# Bugs found

### 2. Agents auto-save loses edits made while a request is in flight

`web/src/features/settings/AgentsDialog/use-agents-auto-save.ts:80-114`

The hook captures `entry` and `previous = held.draft` before awaiting the request. After the response, it re-baselines using that old draft and calls `restoreTypedFields(written, entry, sentValues)` using the same old entry.

Consequently, keystrokes made after the request started are not visible to the restoration logic. The response replaces the current draft with the old snapshot, erasing those keystrokes.

The delete path has the same problem at `use-agents-section.ts:343-368`: `held = draft` is captured before the delete request, and the response uses that stale draft.

**Reproduction:** delay an agent save response, type another character while it is pending, then release the response. The newer character disappears from the form.

---

### 3. A hidden invalid server draft can permanently block model auto-save

**Locations:**

- `web/src/shared/domain/connection-rules.ts:585-606`
- `web/src/features/settings/ServersModels/use-settings-auto-save.ts:129-144`
- `web/src/store/settings.ts:341-353`

`settingsAutoSaveTarget()` always chooses a dirty server draft before a dirty model draft. If that server draft is invalid, `autoSaveNow()` returns at the validation check and never considers the model.

This state is reachable: edit a server into an invalid state, then select a model belonging to the same server. `selectModel()` leaves the dirty `serverDraft` in place while creating a `modelDraft`.

**Reproduction:**

1. Select a server.
2. Clear its name or enter an invalid URL.
3. Select one of its models and edit a model field.
4. No model POST occurs; the invalid hidden server form continues to take priority.

The message logic also prefers `modelDraft` over `serverDraft` at `use-servers-section.ts:202-205`, so the hidden server problem may not even be displayed.

---

### 4. Adding a model can adopt another server’s model ID

**Locations:**

- `web/src/features/settings/ServersModels/use-connection-writes.ts:75-95`
- `web/src/store/settings.ts:462-475`
- Backend uniqueness constraint: `src/core/appdb/constants.py:98-112`

For a new model, `savedRowOf()` searches **all servers** for a model with the requested name. The backend only enforces uniqueness per `(server_id, name)`, so the same name can legally exist under multiple servers.

If another server already has that name, `adoptDraft()` assigns the wrong model’s ID to the new draft. The next edit can then call `/api/models/save` with that wrong ID and modify the other server’s model.

**Reproduction:** server A has `alpha`; server B has another model but not `alpha`. Add a new model named `alpha` under B. The response lookup can select A’s `alpha`, and subsequent edits target A’s row.

---

### 5. Numeric-looking string edits are treated as unchanged

`web/src/shared/domain/connection-rules.ts:523-529`

`sameField()` compares any two filled values through `Number()` when they are not strictly equal. This is appropriate for numeric inputs, but it is also used for server/model names, API keys, prompts, and other string fields.

For example, changing a server name or API key from `"1"` to `"01"` is considered equal because both convert to `1`. No auto-save request is made, although the backend would store different strings.

**Reproduction:** edit an API key from `"1"` to `"01"` and wait for the debounce. No save request is sent.

This is especially problematic for credentials because distinct keys can be silently treated as identical.

---

### 6. Several exit paths discard dirty forms without flushing them

**Agents Close:** `use-agents-section.ts:281-284`  
**Settings Close:** `use-servers-section.ts:293-295`  
**Settings “assign one” action:** `use-servers-section.ts:279-282`

Both Close handlers call `void autoSave.flush()` and immediately close and clear the forms. They do not await the flush. If auto-save is blocked by an in-flight write or a pending delete, the flush returns without writing, and the forms are discarded.

A deterministic reproduction for both dialogs is:

1. Type a valid edit.
2. Ask for Delete, leaving the confirmation pending.
3. Click Close.

Auto-save is blocked by `pendingDelete`, and Close clears the draft without saving it.

The Settings “assign one” action is worse: it calls `closeDialog()` directly, without calling `autoSave.flush()` at all.

---

### 7. Agents creation can be abandoned without a save, and its response can override a newer selection

**Abandonment:** `use-agents-section.ts:291-300`

Selecting another agent row clears `creation` without flushing. If the user has completed a valid new-agent form but clicks a row before the 600 ms debounce, the creation form is discarded and no `/api/agents/add` request occurs.

The comment describes this as deliberate, but it conflicts with the dialog’s promise that leaving a form does not lose typing.

**Selection race:** `use-agents-auto-save.ts:82,105-113`

When a creation write is in flight, the hook captures `wasCreation = true`. Row selection remains possible while that write is pending. When the response arrives, it clears `creation` and sets `sectionKey` back to the new agent’s ID, overriding the row the user just selected.

---

### 8. Clearing an agent persona does not persist

**Frontend:** `web/src/shared/domain/agent-rules.ts:868-889` sends `systemMessage: ''`.

**Backend:**

- `src/api/routes/inputs.py:534-545` converts blank strings to `None`.
- `src/api/routes/agents.py:238-246` passes that `None` to `update_agent`.
- `src/core/appdb/agents.py:382-402` omits the column when the value is `None`.

Thus, clearing an existing persona sends an empty string, the backend interprets it as “leave unchanged,” and the old persona remains stored. The subsequent response re-baselines the form to that old value.

I confirmed with a backend probe that `AgentUpdateIn(systemMessage='')` produces `systemMessage=None` while the field is present in `model_fields_set`.

---

### 9. Failed hub activation writes leave optimistic UI state and can be silent

**Locations:**

- `web/src/features/settings/ServersModels/use-settings-auto-save.ts:157-181,228-231`
- `web/src/store/hubs.ts:260-280`

`toggleActivated()` changes the switch state before writing. `writeHub()` ignores the result of `activate()`, and `activateHub()` returns `null` on failure without rolling back the activation IDs.

For transport failures, `activateHub()` does not even set the hub error because it only handles `EndpointRefusal`.

**Reproduction:** toggle an MCP/LSP switch while the network request fails. The switch remains visually changed, the declaration is unchanged, and there may be no visible error or automatic retry.

## Additional timing-dependent races worth recording

- **Agents late responses after Close:** `runRead()` and `confirmDelete()` do not check `dialogOpen` after awaiting. A late response can repopulate the draft and selection after the dialog has closed (`use-agents-section.ts:177-215,343-368`).
- **Queued hub ticks:** a second tick while a hub write is busy only sets `queued` and returns (`use-settings-auto-save.ts:165-167`). A subsequent declaration refresh can call `seedActivated()` and overwrite the newer switch state before the queued pass reads it (`use-hub-sections.ts:65-72`).
- **Language switching:** `selectLanguage()` checks its version before awaiting `setActiveLanguage()`, but `setActiveLanguage()` itself asynchronously loads a catalogue and changes i18next (`store/language.ts:72-95`, `shared/i18n/index.ts:96-103`). Two overlapping switches can therefore finish out of order.

The existing focused suites for `settingsAutoSave` and `agentModesDialog` passed, but they do not cover these failure, delayed-response, duplicate-name, or pending-delete cases.