// The Editor's centre pane: the surface that shows the active tab, and the rule that
// decides whether it can be typed into.
//
// Four surfaces share this pane, never at once: the code editor (one surface, one
// model, swapped between file buffers), the diff editor (two models, so it cannot use
// the code pane's single model), the rendered-markdown preview — an app-owned
// sibling, because the bundled monaco ESM build ships no markdown preview widget and
// the Monaco host must stay empty of app markup — and the image view, an `<img>`
// on the server's byte route. Each is mounted only for the tab kind that needs it.
//
// **The read/write gate lives here.** The pane is read-only for a view tab and while a
// batch lot runs; a reply streaming does not lock it. The rule itself is
// `shared/domain/editor-mode.ts` (the same answer the tree's badge shows), the surface
// below is handed that verdict, and the one writer of buffer text —
// `writeBufferText` — answers it too, so a surface that ignored its read-only state
// cannot put bytes in the buffer through the back door.
//
// The three cases that produce **no tab** are answered by a line in the pane instead:
// a binary file, a file over the read cap, and nothing open at all. A binary or
// oversized file is the store's message, cleared by the next focus or close; a refused
// *write* is not one of them — that goes to the notice stack, because it must survive
// the next click and stay readable while the user looks at the tree.
//
// Each tab's scroll line and caret are the store's (`viewStates`, keyed by tab), so a
// switch restores them and a view switch keeps them (invariant 8).

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Box, IconButton, Stack, Typography } from '@mui/material'
import CloseOutlinedIcon from '@mui/icons-material/CloseOutlined'

import { density } from '../../../app/theme/density'
import { trText, useTranslation } from '../../../shared/i18n'
import { useBatchStore } from '../../../store/batch'
import { startDiagnosticsRefresh, stopDiagnosticsRefresh } from '../../../store/diagnostics'
import {
  humanSize,
  startFreshnessProbe,
  stopFreshnessProbe,
  useEditorStore,
} from '../../../store/editor'
import { usePaneEditable, writeBufferText } from '../../../store/editor-mode'
import { useSessionStore } from '../../../store/session'
import { useSessionFileOpenStore } from '../../../store/session-file-open'
import { useTreeStore } from '../../../store/tree'
import { useWorkspaceStore } from '../../../store/workspace'
import { applyEditorChord } from '../../../shared/domain/editor-keys'
import { i18n } from '../../../shared/i18n'
import { sanitize } from '../../../shared/render/sanitize'
import { hydrateMermaid } from '../../../shared/render/mermaid'
import { wrapMarkdownTables } from '../../../shared/render/markdown-tables'
import type { FileRecord, ImageRecord } from '../../../shared/domain/editor-buffers'
import type { MonacoLocation } from '../monaco-lsp'
import { MonacoEditor, type MonacoEditorHandle } from './MonacoEditor'
import { MonacoDiffViewer } from './MonacoDiffViewer'
import { TabStrip } from './TabStrip'
import { CloseTabDialog } from './CloseTabDialog'
import { PREVIEW_NOTE_KEY, deletedNoteKey, diffNote, truncatedNote } from './tab-strip-rules'
import { useDiagnosticsReadout } from '../diagnostics/diagnostics-readout'
import { QuickOpenDialog } from '../search/QuickOpenDialog'
import { revealTabPath } from '../tree/use-tree-reads'
import { workspaceLabel } from '../../../shared/domain/workspace-label'
import { useQuickOpenStore } from '../../../store/quick-open'
import { useSearchStore } from '../../../store/search'

/** The id exactly one element holds at a time, which is what makes the chips'
 * `aria-controls` honest. */
export const PANE_ID = 'editor-pane'

export function EditorArea() {
  const { t } = useTranslation()
  const open = useEditorStore((state) => state.open)
  const active = useEditorStore((state) => state.active)
  const loading = useEditorStore((state) => state.loading)
  const message = useEditorStore((state) => state.message)
  const probeError = useEditorStore((state) => state.probeError)
  const folder = useWorkspaceStore((state) => state.workspace)
  const activeView = useSessionStore((state) => state.activeView)
  const selected = useTreeStore((state) => state.selected)
  // The WorkBench's open intent. Watched as state, not taken at mount: a pending
  // request must be opened once it *becomes* visible, not when this pane happens to
  // mount — the shell may switch the screen after the request was raised. The lot's
  // flag rides along so a request left pending while one ran is taken when it stops.
  const openRequest = useSessionFileOpenStore((state) => state.request)
  const lotActive = useBatchStore((state) => state.active)

  const client = useQueryClient()

  // The buffer the pane shows — a file, a diff or a preview, whichever tab is active.
  // Matched on `key`, not `path`: a file buffer and a diff of that same file are two
  // tabs about one path, and the pane has to tell them apart.
  const tab = useMemo(() => open.find((item) => item.key === active) ?? null, [open, active])
  const activeIndex = open.findIndex((item) => item.key === active)

  // The freshness tick belongs to the pane that shows its answer, and runs only while
  // that answer can be read: the Editor view visible and something open. A reply in
  // flight is no reason to stop — the pane stays editable then. One timer, here.
  useEffect(() => {
    if (activeView === 'editor' && open.length > 0) startFreshnessProbe()
    else stopFreshnessProbe()
    return () => stopFreshnessProbe()
  }, [activeView, open.length])

  // The diagnostics triggers are armed while this pane is on screen and disarmed with
  // it. The store owns the one timer, the subscriptions and the request; the pane only
  // says when they are wanted. Nothing here is a trigger of its own: no interval, no
  // poll and no DOM listener in this block.
  useEffect(() => {
    startDiagnosticsRefresh()
    return () => stopDiagnosticsRefresh()
  }, [])

  // A tree click opens the file it selected (append-or-focus, never refetch).
  // Selections published *by* this pane (`source: 'tab'`) are skipped: they are the
  // echo of the reveal below, and replaying one would be a redundant open of the
  // buffer that caused it.
  useEffect(() => {
    if (!selected || selected.source === 'tab') return
    if (selected.path) void useEditorStore.getState().openFile(selected.path)
  }, [selected])

  // The WorkBench's "open this changed file" intent, taken here and only once: the
  // take both clears and hands out the request, so no re-render or remount replays
  // it. The tree reveal after the open is the existing one below — it follows the
  // active tab, so it needs nothing here. A refused open is answered by the store's
  // own pane message; nothing of this adds a second line.
  useEffect(() => {
    if (activeView !== 'editor' || !openRequest) return
    // A running lot puts this screen out of reach, so a request still pending is
    // left pending rather than opened against a screen the app refuses — and taken
    // when the lot stops. No queue: the rows are inert while a lot runs, so one
    // cannot be raised in this state.
    if (lotActive) return
    const request = useSessionFileOpenStore.getState().takeOpenRequest()
    if (!request) return
    if (request.destination === 'diff') void useEditorStore.getState().openDiff(request.path)
    else void useEditorStore.getState().openFile(request.path)
  }, [activeView, openRequest, lotActive])

  // The other direction of the same link: whichever way the active buffer changes — a
  // chip click, an arrow key on the strip, the neighbour a closed tab leaves — the tree
  // selects that file, opening the collapsed branches its row hides under.
  // `active` is a tab *key*, so it is translated to the file path first: a diff tab
  // belongs to the same row in the tree as the file it diffs. No DOM focus moves here:
  // the chip the user just clicked keeps it.
  useEffect(() => {
    if (!active) return
    const record = useEditorStore.getState().recordForKey(active)
    if (record) void revealTabPath(client, folder, record.path)
  }, [active, folder, client])

  // Whether the finder is up is the pane's own view state: it belongs to the surface that
  // raises it — the window-level Ctrl+P and Monaco's own command — and nothing else reads
  // it. The candidates are re-walked on **every** open, so the list stays honest after
  // renames, deletes and new files made since the last one.
  const [quickOpen, setQuickOpen] = useState(false)
  const openQuickOpen = useCallback(() => {
    setQuickOpen(true)
    void useQuickOpenStore.getState().load()
  }, [])

  // The window-level chords: Ctrl+S saves the active buffer, Ctrl+Shift+S every dirty
  // one, Ctrl+W closes the active tab (asking first when it is dirty), Ctrl+P raises the
  // finder. Which key means what — and when the pane may consume it at all — is decided in
  // `shared/domain/editor-keys`; this is the listener and its effects.
  //
  // One owner for all of them, deliberately: a Monaco keybinding is the other way to
  // bind Ctrl+S, but the pane is read-only in some modes, and a chord that stops
  // working depending on that mode is worse than one more listener.
  useEffect(() => {
    const onKeydown = (event: KeyboardEvent) => {
      applyEditorChord(
        event,
        {
          activeTab: useSessionStore.getState().activeView,
          active: useEditorStore.getState().active,
        },
        {
          save: () => {
            const key = useEditorStore.getState().active
            if (key) void useEditorStore.getState().saveFile(key)
          },
          'save-all': () => void useEditorStore.getState().saveAllDirty(),
          close: () => {
            const key = useEditorStore.getState().active
            if (key) useEditorStore.getState().requestCloseTab(key)
          },
          // The finder, raised the same way from the pane and from inside Monaco.
          'quick-open': openQuickOpen,
        },
      )
    }
    window.addEventListener('keydown', onKeydown)
    return () => window.removeEventListener('keydown', onKeydown)
  }, [openQuickOpen])

  // The buffer's text has one writer: `writeBufferText`, which refuses while the gate
  // is shut. The code surface calls it, and a surface that ignored its read-only state
  // cannot put bytes into the record through the back door.

  // The code pane's one instance, for the three imperative things it accepts: the reveal
  // of a search hit or a definition target, the focus return after a quick-open pick, and
  // the marker set. It is `null` whenever the branch that renders it is not — a diff tab,
  // a preview tab, or no active tab at all — which is what makes a stale hit a no-op
  // rather than a throw.
  const surface = useRef<MonacoEditorHandle>(null)

  // The third, independent watcher: a clicked search hit asks the pane to move the caret.
  // It watches the queued coordinates *and* the active tab, because the click and the
  // buffer are not in the same moment: `openHit` queues the reveal and *then* publishes
  // the selection, so the hit's file may still be fetching, or may not be a tab at all.
  // Handing the coordinates over too early would move the caret in whatever buffer the
  // shared surface is showing and spend the queue, so the pane waits until the active tab
  // *is* the hit's path.
  //
  // A diff or preview tab of the hit's path has no caret to move: `surface` is `null` for
  // those branches, so the `?.` makes a stale hit a no-op instead of a throw, and the
  // queue is still cleared. A hit whose file never opens leaves the queue alone — the
  // pane's refused-open message is the answer. Once handed over, the clear keeps a later
  // re-render from re-applying an old reveal: the queue has one owner, and the clamp
  // decision is the surface's (`clampReveal`), not this effect's.
  const reveal = useSearchStore((state) => state.pendingReveal)
  useEffect(() => {
    if (!reveal || !tab || tab.path !== reveal.path) return
    useSearchStore.getState().takeReveal(reveal.path)
    surface.current?.revealPosition({ line: reveal.line, column: reveal.column })
  }, [reveal, tab])

  // The marker surface's one caller. An accepted answer reaches it here — and *only*
  // here — and a re-application after a buffer swap reaches it through the same effect,
  // because the path is part of what is watched: a model swap drops its marks with the
  // model, so the set has to be handed over again when the buffer comes back. Whole
  // replacement is the surface's own semantics, so what travels is exactly the current
  // set — including an empty one, which is how a fixed defect's underline is cleared.
  // The set and the counts the bar shows are the same readout of the same answer, so a
  // number and the squiggles beside it cannot disagree.
  const { markers } = useDiagnosticsReadout()
  useEffect(() => {
    // Only a *file* buffer has a code surface to mark: a diff tab, a preview tab and an
    // empty pane have none. The surface's own empty-path rule would make that a no-op
    // anyway; skipping it here keeps the call sites few.
    if (tab?.kind !== 'file') return
    surface.current?.setMarkers(markers)
  }, [tab?.kind, tab?.path, markers])

  // A definition answer that names *another* file. The surface never opens a buffer — the
  // pane owns that — so the target arrives here as `{path, lineNumber, column}` in the
  // pane's own 1-based coordinates.
  //
  // The open goes through the existing `openFile` flow, so a refused open (binary, over
  // the cap, gone since) is answered by the pane's own message. The reveal then goes
  // through the surface's queue and clamp — the same one a search hit uses — which absorbs
  // the timing: the surface may still be swapping its model.
  //
  // A target in the *same* file reveals directly: there is no buffer to open.
  const onDefinition = useCallback(async (target: MonacoLocation) => {
    if (!target?.path) return
    const position = { line: target.lineNumber, column: target.column, path: target.path }
    const { active, openFile, recordForKey } = useEditorStore.getState()
    if (recordForKey(active ?? '')?.path === target.path) {
      surface.current?.revealPosition(position)
      return
    }
    const record = await openFile(target.path)
    if (!record) return
    surface.current?.revealPosition(position)
  }, [])

  const revealTab = useCallback(
    (path: string) => void revealTabPath(client, folder, path),
    [client, folder],
  )

  const rootLabel = workspaceLabel(folder)
  // The note lines are resolved once here, so each renders its translated text.
  const diffNoteText = tab?.kind === 'diff' ? diffNote(tab) : null
  const previewTruncatedNote =
    tab?.kind === 'preview' ? truncatedNote(tab.truncatedAt, humanSize) : null
  const fileTruncatedNote =
    tab?.kind === 'file' && tab.truncated ? truncatedNote(tab.truncatedAt, humanSize) : null
  const deletedNoteText = tab?.kind === 'file' && tab.deleted ? deletedNoteKey(tab) : null

  return (
    <Box
      component="section"
      aria-label={t('editor.area.ariaLabel')}
      data-testid="editor-area"
      sx={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, minWidth: 0 }}
    >
      <TabStrip onReveal={revealTab} />

      <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        {!tab && !message ? (
          <EmptyPane loading={loading} rootLabel={rootLabel} />
        ) : (
          <Stack sx={{ minHeight: 0, flex: 1 }}>
            {/* A probe that could not answer is not evidence that a file changed, so no
                buffer is marked — but the pane should not imply its buffers are fresh
                either. A plain caption, not an alert and not dismissible: it is a state
                of the pane, and it clears by itself as soon as a probe answers again. */}
            {probeError ? (
              <Typography
                variant="caption"
                role="status"
                color="warning.main"
                data-testid="editor-probe-error"
                sx={{ px: 1, py: 0.25 }}
              >
                {probeError}
              </Typography>
            ) : null}

            {/* The path is echoed with the reason, so a policy refusal reads as "this
                file is protected", not as a broken tab. */}
            {message ? <PaneMessage /> : null}

            {tab?.kind === 'diff' ? (
              <>
                {/* What the two columns are, rather than left to be guessed. */}
                <Typography
                  variant="caption"
                  color="text.secondary"
                  data-testid="editor-diff-note"
                  sx={{ px: 1, py: 0.25 }}
                >
                  {diffNoteText ? trText(t, diffNoteText) : ''}
                </Typography>
                {/* A diff is a second Monaco surface, never the code pane's: it needs
                    two models, and the pane swaps one between buffers. It is read-only
                    whatever the chat is doing — there is no buffer here to type into —
                    and it carries no `data-path`/`data-language` of its own: those two
                    answer *what is the buffer on screen*, and this tab has two texts
                    instead of one. The grammar still reaches the surface, as a prop. */}
                <Box
                  id={PANE_ID}
                  component="div"
                  role="tabpanel"
                  aria-labelledby={`editor-tab-${activeIndex}`}
                  data-testid="editor-diff-surface"
                  data-readonly="true"
                  sx={{ flex: 1, minHeight: 0, overflow: 'hidden' }}
                >
                  <MonacoDiffViewer
                    original={tab.original}
                    modified={tab.modified}
                    language={tab.language}
                    ariaLabel={t('editor.area.diffOf', { path: tab.path })}
                  />
                </Box>
              </>
            ) : null}

            {tab?.kind === 'preview' ? (
              <>
                {/* The preview is a snapshot, not a live binding to the buffer or the
                    disk — this line is the honesty half of that bargain, and "Preview
                    again to refresh" is the whole refresh affordance. */}
                <Typography
                  variant="caption"
                  color="text.secondary"
                  data-testid="editor-preview-note"
                  sx={{ px: 1, py: 0.25 }}
                >
                  {t(PREVIEW_NOTE_KEY)}
                </Typography>
                {tab.truncated ? (
                  /* A truncated `.md` renders a *fragment* (an unclosed fence swallows
                     the rest of the file as one code block), so this caption is the only
                     thing that says so. */
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    data-testid="editor-truncated-note"
                    sx={{ px: 1, py: 0.25 }}
                  >
                    {previewTruncatedNote ? trText(t, previewTruncatedNote) : ''}
                </Typography>
                ) : null}
                {/* App-owned, and it carries the pane's id like the other two panels. It
                    is *not* the Monaco host: that one is `overflow: hidden` because
                    Monaco owns its own scroller, and reusing it would leave a rendered
                    document that cannot scroll. */}
                <PreviewSurface html={tab.html} labelledBy={`editor-tab-${activeIndex}`} />
              </>
            ) : null}

            {tab?.kind === 'image' ? (
              <ImageSurface record={tab} labelledBy={`editor-tab-${activeIndex}`} />
            ) : null}

            {tab?.kind === 'file' ? (
              <>
                {/* A partial is never presented as a whole: the server only sets
                    `truncated` when the file grew past its cap mid-read, so this says
                    which prefix is on screen rather than implying the file ends here. */}
                {tab.truncated ? (
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    data-testid="editor-truncated-note"
                    sx={{ px: 1, py: 0.25 }}
                  >
                    {fileTruncatedNote ? trText(t, fileTruncatedNote) : ''}
                  </Typography>
                ) : tab.deleted ? (
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    data-testid="editor-deleted-note"
                    sx={{ px: 1, py: 0.25 }}
                  >
                    {deletedNoteText ? t(deletedNoteText) : ''}
                  </Typography>
                ) : null}
                <CodeSurface
                  record={tab}
                  labelledBy={`editor-tab-${activeIndex}`}
                  surfaceRef={surface}
                  onDefinition={onDefinition}
                  onQuickOpen={openQuickOpen}
                />
              </>
            ) : null}
          </Stack>
        )}
      </Box>

      {/* The pane's own confirmation: a dirty buffer is never closed by the gesture
          that asked for it. */}
      <CloseTabDialog />

      {/* The finder, raised by Ctrl+P from either half of the chord rule. Its candidates
          are the Query cache's; its query and its selection are the quick-open store's. */}
      <QuickOpenDialog
        open={quickOpen}
        onClose={() => setQuickOpen(false)}
        // The caret back in the buffer the pick just opened — the pane owns the surface,
        // so it is the one that says how.
        onPicked={() => surface.current?.focus()}
      />
    </Box>
  )
}

/** What the last click answered when it did not produce a buffer. One sentence, and
 * the path it is about, so a refusal reads as "this file is protected". */
function PaneMessage() {
  const { t } = useTranslation()
  const message = useEditorStore((state) => state.message)
  if (!message) return null
  const isError = message.tone === 'error'
  return (
    <Stack
      direction="row"
      sx={{ alignItems: 'center', gap: 0.5, px: 1, py: 0.25 }}
      role="alert"
      data-testid="editor-pane-message"
      data-tone={message.tone}
    >
      <Typography
        variant="body2"
        sx={{ color: isError ? 'error.main' : 'text.secondary' }}
        data-testid="editor-pane-message-text"
      >
        {message.text}
      </Typography>
      <Typography
        variant="caption"
        sx={{ fontFamily: 'var(--mui-font-family-monospace)', color: 'text.secondary' }}
        data-testid="editor-pane-message-path"
      >
        {message.path}
      </Typography>
      <IconButton
        size="small"
        aria-label={t('editor.area.dismissMessageAria')}
        title={t('editor.area.dismiss')}
        data-testid="editor-pane-message-dismiss"
        onClick={() => useEditorStore.getState().clearMessage()}
        sx={{ ml: 'auto' }}
      >
        <CloseOutlinedIcon sx={{ fontSize: density.iconSize }} />
      </IconButton>
    </Stack>
  )
}

/** Nothing open: the tab's folder is named, because an empty pane that named no folder
 * could be any checkout. */
function EmptyPane({ loading, rootLabel }: { loading: boolean; rootLabel: string }) {
  const { t } = useTranslation()
  return (
    <Stack
      sx={{ alignItems: 'center', justifyContent: 'center', gap: 1, flex: 1, p: 3 }}
      data-testid="editor-empty-pane"
    >
      <Typography variant="body1" data-testid="editor-empty-title">
        {loading ? t('shared.loading') : t('editor.area.emptyTitle', { label: rootLabel })}
      </Typography>
      <Typography variant="body2" sx={{ color: 'text.secondary' }} data-testid="editor-empty-hint">
        {loading
          ? t('editor.area.loadingHint', { label: rootLabel })
          : t('editor.area.emptyHint')}
      </Typography>
    </Stack>
  )
}

/** The code pane's host: the tabpanel the chips point at, and the element the Monaco
 * surface mounts inside (the surface itself is `MonacoEditor.tsx`, and its one writer
 * of buffer text is `writeBufferText`). The wrapper is app-owned and stays empty of
 * anything but the surface, and the three facts the surface needs are stated on it:
 *
 *   * `data-readonly` — the gate. The pane is read/write only while the chat is
 *     idle; the same verdict the tree's badge shows.
 *   * `data-view-state` — whether the store holds this tab's scroll line and caret,
 *     which is what a tab switch restores them from.
 *   * `data-path` / `data-language` — the buffer and the grammar the surface is handed.
 *
 * The surface is created **once** for the pane and swapped between file buffers, so a
 * tab switch is a model swap: the scroll line, the caret and the worker session ride
 * across it. */
function CodeSurface({
  record,
  labelledBy,
  surfaceRef,
  onDefinition,
  onQuickOpen,
}: {
  record: FileRecord
  labelledBy: string
  surfaceRef: RefObject<MonacoEditorHandle | null>
  onDefinition: (target: MonacoLocation) => void
  onQuickOpen: () => void
}) {
  const { t } = useTranslation()
  const editable = usePaneEditable()
  const remembered = useEditorStore((state) => state.viewStates[record.key])

  return (
    <Box
      id={PANE_ID}
      component="div"
      role="tabpanel"
      aria-labelledby={labelledBy}
      data-testid="editor-code-surface"
      data-readonly={editable ? 'false' : 'true'}
      data-path={record.path}
      data-language={record.language}
      data-view-state={remembered === undefined ? 'none' : 'saved'}
      sx={{ flex: 1, minHeight: 0, overflow: 'hidden' }}
    >
      <MonacoEditor
        ref={surfaceRef}
        content={record.text}
        language={record.language}
        path={record.path}
        readonly={!editable}
        ariaLabel={t('editor.area.contentsOf', { path: record.path })}
        onDefinition={onDefinition}
        onQuickOpen={onQuickOpen}
        onTextChange={(text) => writeBufferText(record.path, text)}
      />
    </Box>
  )
}

/** The rendered-markdown panel.
 *
 * The record's `html` is a **snapshot**: it was produced once, by the app's one
 * renderer, from the one read that opened the tab. It passes through the sanitizer
 * again on the way to the DOM, which is what makes the sanitiser rule a property of
 * this element rather than of the store that filled the record.
 *
 * Mermaid is the part a string render cannot produce: the diagram is drawn into the
 * live node afterwards, and a hydration that is no longer the newest one is dropped
 * rather than writing into nodes that have since been replaced.
 */
function PreviewSurface({ html, labelledBy }: { html: string; labelledBy: string }) {
  const rootRef = useRef<HTMLDivElement>(null)
  const tokenRef = useRef(0)

  // The table wrap lands with the commit that set the html, so a wide table is
  // contained before the browser ever paints it stretched.
  useLayoutEffect(() => {
    const root = rootRef.current
    if (root) wrapMarkdownTables(root)
  }, [html])

  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    tokenRef.current += 1
    const token = tokenRef.current
    void hydrateMermaid(root, { isValid: () => token === tokenRef.current })
    markPreviewImages(root)
  }, [html])

  return (
    <Box
      ref={rootRef}
      id={PANE_ID}
      component="div"
      role="tabpanel"
      aria-labelledby={labelledBy}
      data-testid="editor-preview-surface"
      sx={{
        flex: 1,
        minHeight: 0,
        overflow: 'auto',
        px: 1.5,
        py: 1,
        // A preview image displays at its natural size, within the panel.
        '& img': { maxWidth: '100%' },
        // An image the rewrite accepted but that could not be fetched stays in
        // the document, marked: the attribute alone reserves the element's own
        // space, so a load or a failure never resizes the panel around it.
        '& img[data-image-unavailable="true"]': {
          minHeight: 40,
          minWidth: 120,
          boxSizing: 'border-box',
          border: '1px dashed',
          borderColor: 'divider',
          borderRadius: 1,
          color: 'text.secondary',
          font: 'var(--mui-caption)',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          '&::before': { content: `"${i18n.t('editor.area.imageUnavailable')}"` },
        },
      }}
      dangerouslySetInnerHTML={{ __html: sanitize(html) }}
    />
  )
}

// An image whose bytes the app refused (404, 413, a refused format) is marked
// in place — never removed: the reference is information for whoever writes the
// document. Images without the marker (untouched references) keep the browser's
// own behaviour.
function markPreviewImages(root: HTMLElement): void {
  for (const image of root.querySelectorAll<HTMLImageElement>('img[data-image-unavailable="false"]')) {
    const mark = () => image.setAttribute('data-image-unavailable', 'true')
    if (image.complete) {
      if (!image.naturalWidth) mark()
      continue
    }
    image.addEventListener('error', mark, { once: true })
  }
}

/** The image tab's surface: one `<img>` on the record's byte-route URL, the
 * server serving the content type. A route that cannot serve the file answers
 * with a refusal status, and the panel says so in place of a broken picture —
 * the same honesty mark the preview's unavailable images carry. */
function ImageSurface({
  record,
  labelledBy,
}: {
  record: ImageRecord
  labelledBy: string
}) {
  const { t } = useTranslation()
  // The URL is the failure's identity: a new URL (a new tab, or a re-open with a
  // fresh token) starts unmarked, so React discards the old mark when it changes
  // rather than an effect resetting it after a cascading render.
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const unavailable = failedUrl === record.url

  return (
    <Box
      id={PANE_ID}
      component="div"
      role="tabpanel"
      aria-labelledby={labelledBy}
      data-testid="editor-image-surface"
      sx={{
        flex: 1,
        minHeight: 0,
        overflow: 'auto',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        p: 1.5,
      }}
    >
      {unavailable ? (
        <Typography variant="body2" sx={{ color: 'text.secondary' }}>
          {t('editor.area.imageUnavailable')}
        </Typography>
      ) : (
        <Box
          component="img"
          src={record.url}
          alt={record.name}
          onError={() => setFailedUrl(record.url)}
          sx={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
        />
      )}
    </Box>
  )
}
