# Bugs found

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