// The write half of the Editor's buffer store: the guarded save, the freshness
// probe, and the conflict that answers them.
//
// It is a slice of `store/editor.ts`, not a second store: the records it mutates
// are the same ones the tab strip renders.
//
// `saveFile` is the only thing that writes. A save is safe because the record's
// `mtime` goes back as the guard's `ifUnmodifiedSince` token, so a disk that moved
// since the read answers 409 instead of being overwritten — and a 409 is an answer,
// never a reason to re-send.
//
// Freshness: the WorkBench and the terminal write the same files and neither can
// report which path it touched, so nothing here watches the filesystem — a watcher
// on a working location of `$HOME` is a file-descriptor problem. Instead the pane
// asks `GET /api/fs/stat` for the paths it holds open; what an answer *means* per
// buffer is `applyProbeAnswer`. The tick belongs to the component that mounts the
// pane (one poll owner), not to this module.

import type { FsSaveConflict, FsStatEntry } from '../shared/api/schema/fs'
import { fsSaveConflict } from '../shared/api/schema/fs'
import { describeRefusal, EndpointRefusal } from '../shared/api/client'
import { queryKeys } from '../shared/api/keys'
import { readFsFile, saveFsFile, statFsPaths } from '../shared/api/fs'
import {
  conflictDiffRecord,
  diffKeyFor,
  type ConflictDetail,
  type ConflictKind,
  type ConflictOnScreen,
  type DiffRecord,
  type FileRecord,
  type SaveOutcome,
} from '../shared/domain/editor-buffers'
import { queryClient } from '../app/query-client'
import { useChatStore } from './chat'
import { useNoticesStore } from './notices'
import { useSessionStore } from './session'
import { useWorkspaceStore } from './workspace'
import type { EditorSliceSet, EditorSliceGet, EditorWritesSlice } from './editor-types'

// Slack when comparing a buffer's mtime against the disk one, the same number and
// argument as `editorfs.constants.MTIME_GUARD_EPSILON`: a filesystem tick and a JSON
// float round-trip are not exact, so an exact comparison would report a change for a
// save that only just landed.
export const MTIME_EPSILON = 0.01

export function editorWritesSlice(set: EditorSliceSet, get: EditorSliceGet): EditorWritesSlice {
  const root = () => useWorkspaceStore.getState().workspace
  const notices = () => useNoticesStore.getState()

  function fileRecordFor(key: string): FileRecord | null {
    const record = get().open.find((item) => item.key === key)
    return record?.kind === 'file' ? record : null
  }

  function diffRecordFor(path: string): DiffRecord | null {
    const record = get().open.find((item) => item.key === diffKeyFor(path))
    return record?.kind === 'diff' ? record : null
  }

  function fileChange(key: string, change: (record: FileRecord) => FileRecord): void {
    set((state) =>
      state.open.some((item) => item.key === key)
        ? {
            open: state.open.map((item) =>
              item.key === key && item.kind === 'file' ? change(item) : item,
            ),
          }
        : {},
    )
  }

  // -- the guarded save ------------------------------------------------------

  // Send one buffer to the server's guarded save route (see PUT /api/fs/file). Two
  // client-only rules: a buffer read `truncated` is half a file, so sending it back
  // would delete the rest, and the token is the mtime that read reported, sent as
  // `ifUnmodifiedSince` so a disk that moved answers 409 instead of being silently
  // overwritten.
  //
  // A successful save re-baselines — the saved text and the payload's mtime, the
  // server's truth, never a local guess — where a conflict is recorded on the record
  // for the pane to offer reload-or-overwrite. `{ force: true }` omits the token ("I
  // know the disk moved, I merged by hand"): the *only* caller allowed to, and the
  // server logs a token-less save for that reason.
  //
  // A refusal that is not a conflict becomes a notice, because a buffer that could not
  // be written is work the user still holds; a *conflict* raises none when it is on
  // screen, the dialog being that interaction. A 200 also re-reads the git marks,
  // which would otherwise keep the file looking unmodified.
  async function saveFile(
    key: string,
    { force = false }: { force?: boolean } = {},
  ): Promise<SaveOutcome> {
    const record = fileRecordFor(key)
    if (!record) return { ok: false, reason: 'not-savable' }
    if (record.truncated || record.binary) {
      // A half-read buffer is not the file, and a buffer was never opened for binary
      // content in the first place — either would destroy what is on disk. The server
      // refuses both on its own terms too.
      return { ok: false, reason: record.truncated ? 'truncated' : 'binary' }
    }
    if (record.saving) return { ok: false, reason: 'in-flight' }
    fileChange(key, (item) => ({ ...item, saving: true }))

    let refusal: EndpointRefusal | null = null
    let payload: Awaited<ReturnType<typeof saveFsFile>> | null = null
    try {
      payload = await saveFsFile(root(), {
        path: record.path,
        text: record.text,
        // The token is the mtime that read handed out, and it travels **only when
        // there is one**: a forced save omits it on purpose, and a record that was
        // never given an mtime has no expectation to name. The key is absent rather
        // than null, because the route logs a token-less save as the shape of a
        // client bug, and a silent null would be indistinguishable from that.
        ...(force || record.mtime === null ? {} : { ifUnmodifiedSince: record.mtime }),
      })
    } catch (exc) {
      if (exc instanceof EndpointRefusal) refusal = exc
    }

    // The in-flight flag goes back either way: a save that never landed must not leave
    // the record locked.
    fileChange(key, (item) => ({ ...item, saving: false }))
    const current = fileRecordFor(key)
    if (!current) {
      return payload ? { ok: true, path: record.path } : { ok: false, reason: 'network' }
    }

    if (payload) {
      // The notice about a failed write to *this* path is answered by this one
      // landing; leaving it up would say the buffer is still unwritten.
      notices().dismissForPath(current.path)
      fileChange(current.key, (item) => ({
        ...item,
        baseline: item.text,
        dirty: false,
        // The completion signal the pane's diagnostics refresh watches: a save that
        // landed is a new baseline on disk, so the analysis should describe the saved
        // text. Bumped here, the one place a save is confirmed, so save-all, a
        // conflict resolution and save-and-close are all covered.
        savedAt: item.savedAt + 1,
        size: payload?.size ?? item.size,
        mtime: payload?.mtime ?? item.mtime,
        // The path is there and it agrees with the buffer, so every freshness marker
        // this record carried is now false.
        deleted: false,
        stale: false,
        conflict: null,
        conflictDetail: null,
      }))
      syncConflict()
      // The two sides are the same text now, so a comparison of them has nothing left
      // to show.
      dropConflictDiff(current.path)
      // A write that landed is news the tree draws, so the marks are asked for again —
      // the cached answer predates this save.
      void queryClient.invalidateQueries({ queryKey: queryKeys.fsStatus(root()) })
      return { ok: true, path: current.path }
    }

    // 409 whose detail is the {reason, path, diskMtime, bufferMtime} object: the disk
    // moved, this save did not land, and both numbers are kept so the pane can name
    // them when it offers reload-or-overwrite.
    const conflict = conflictDetailOf(refusal)
    if (conflict) {
      setConflict(current.key, 'stale', {
        diskMtime: conflict.diskMtime,
        bufferMtime: conflict.bufferMtime,
        stale: true,
      })
      // For the buffer on screen the *dialog* is the interaction, and a refusal line
      // behind a modal is noise. For one the pane is not showing — a save-all that
      // stopped on a background tab — no dialog will appear, so the conflict needs its
      // one line here.
      //
      // `warn`, not `error`: this is not the server refusing a write (those are
      // `error` and survive a focus change — a click must not eat the reason a buffer
      // is still unsaved). It is news that the disk moved.
      if (get().active !== current.key) {
        notices().notice(
          'warn',
          `Could not save ${current.path}: the file changed on disk — resolve the conflict first`,
          current.path,
        )
      }
      syncConflict()
      return { ok: false, reason: 'conflict', path: current.path }
    }

    if (!refusal) {
      const text = `Could not save ${current.path}: the API could not be reached`
      notices().notice('error', text, current.path)
      return { ok: false, reason: 'network', text }
    }

    // Everything else — the chat-stream 409 (whose detail is a sentence), a policy
    // 422, an over-cap 413, a 5xx: the server named the rule, the buffer keeps its
    // edits, and the refusal stays on screen until it is dismissed or a write to that
    // path lands. The server's sentence is shown verbatim.
    const text = `Could not save ${current.path}: ${describeRefusal(refusal.body, `the request was refused (${refusal.status})`)}`
    notices().notice('error', text, current.path)
    return { ok: false, reason: 'refused', path: current.path, text }
  }

  // The 409 whose detail is an object is the save guard's conflict; the same status
  // raised by the chat-stream gate carries a *sentence*, which is a refusal. The
  // object is the `detail`, so that is what is parsed.
  function conflictDetailOf(refusal: EndpointRefusal | null): FsSaveConflict | null {
    if (!refusal || refusal.status !== 409) return null
    const detail = (refusal.body as { detail?: unknown } | null)?.detail
    const parsed = fsSaveConflict.safeParse(detail)
    return parsed.success ? parsed.data : null
  }

  // Save every dirty file buffer, one at a time in the tab strip's order.
  // Sequentially on purpose: parallel writes from one client are how a self-inflicted
  // 409 happens, and the answer should arrive in the order the user can see the chips
  // in.
  //
  // A refusal stops the run: it usually names a reason that applies to the rest (a
  // reply streaming, the working location moving), and the buffers before it are saved
  // while the rest keep their dots. One run at a time, joined like the probe, so a
  // held Ctrl+Shift+S cannot queue a second pass and read its own first in-flight
  // guard as a failure.
  let saveAllInflight: Promise<{ saved: string[]; failure: SaveOutcome | null }> | null = null

  async function saveAllDirty(): Promise<{ saved: string[]; failure: SaveOutcome | null }> {
    if (saveAllInflight) return saveAllInflight
    const run = (async () => {
      const keys = get()
        .open.filter((item) => item.kind === 'file' && item.dirty)
        .map((item) => item.key)
      const saved: string[] = []
      let failure: SaveOutcome | null = null
      for (const key of keys) {
        const result = await saveFile(key)
        if (result.ok) saved.push(key)
        else {
          failure = result
          break
        }
      }
      return { saved, failure }
    })()
    saveAllInflight = run
    try {
      return await run
    } finally {
      saveAllInflight = null
    }
  }

  // Re-GET and swap the text. Driven by the freshness probe (the model wrote the file
  // underneath a buffer), never by a Save — a save already has the disk's newest
  // bytes.
  async function reloadFile(path: string): Promise<FileRecord | null> {
    const record = fileRecordFor(path)
    if (!record) return null
    try {
      const body = await readFsFile(root(), path)
      if (body.binary) return null
      const fresh = body.text ?? ''
      fileChange(record.key, (item) => ({
        ...item,
        text: fresh,
        // A reload is a fresh read from disk, so the disk text becomes the new
        // baseline: the buffer is clean against it again.
        baseline: fresh,
        dirty: false,
        size: body.size ?? item.size,
        mtime: body.mtime ?? item.mtime,
        truncated: !!body.truncated,
        truncatedAt: body.truncatedAt ?? null,
        deleted: false,
        stale: false,
        // Disk's text is now the buffer's, so any pending conflict about this buffer is
        // answered — whichever side was right.
        conflict: null,
        conflictDetail: null,
        reloadedAt: item.reloadedAt + 1,
      }))
      syncConflict()
      dropConflictDiff(record.path)
      // Taking the disk's copy answers everything this buffer's write feedback was
      // about — the conflict and any refusal to send it.
      notices().dismissForPath(record.path)
      return fileRecordFor(path)
    } catch {
      return null
    }
  }

  // -- freshness ------------------------------------------------------------

  // Whether asking is worth a request at all. The tab strip is the only reader of the
  // answer, so a hidden Editor view gets no poll; a streaming reply is a known writer,
  // the pane is read-only meanwhile, and a conflict the user cannot act on is noise.
  // With only diff tabs open there is no buffer that can be stale.
  function probeIsUseful(): boolean {
    if (useSessionStore.getState().activeView !== 'editor') return false
    if (useChatStore.getState().phase !== 'idle') return false
    return get().open.some((item) => item.kind === 'file')
  }

  // Record a conflict, keeping its age when it is the *same* news. The probe re-reads
  // the same moved file on every tick, and re-stamping each time would make a
  // dismissed dialog pop back up five seconds later. A new kind, or a disk that moved
  // *again*, is news and is stamped — returning true, which is how the callers tell
  // news from the same news re-read.
  function setConflict(
    key: string,
    kind: ConflictKind,
    detail: ConflictDetail & { stale?: boolean },
  ): boolean {
    const record = fileRecordFor(key)
    if (!record) return false
    const same =
      record.conflict === kind &&
      (detail.diskMtime ?? null) === (record.conflictDetail?.diskMtime ?? null) &&
      (detail.bufferMtime ?? null) === (record.conflictDetail?.bufferMtime ?? null)
    fileChange(key, (item) => ({
      ...item,
      ...(detail.stale === undefined ? {} : { stale: detail.stale }),
      conflict: kind,
      conflictDetail: { diskMtime: detail.diskMtime, bufferMtime: detail.bufferMtime },
      ...(same ? {} : { conflictAt: Date.now() }),
    }))
    return !same
  }

  // What one stat answer means for one record: each branch below is a row of the table
  // the pane's wording follows. A probe that says nothing (no `mtime` to compare)
  // leaves the record exactly as it was, and the probe awaits this per record so a
  // tick settles with its records settled.
  //
  // A buffer whose save is in flight is skipped whole: that payload is the freshest
  // truth about the path, so a stat taken *before* it landed describes a disk that no
  // longer exists — applying it would swap another writer's text into the buffer, and
  // the confirmed save would then call that text its own baseline.
  async function applyProbeAnswer(key: string, probe: FsStatEntry): Promise<void> {
    const record = fileRecordFor(key)
    if (!record || record.saving) return

    if (probe.exists === false) {
      // The path is gone. A clean buffer loses nothing (it *is* the disk's copy, minus
      // the file); a dirty one holds work that lives nowhere else, which is the only
      // case that becomes a conflict.
      fileChange(key, (item) => ({
        ...item,
        deleted: true,
        stale: false,
        ...(item.dirty ? {} : { conflict: null, conflictDetail: null }),
      }))
      if (record.dirty) {
        const fresh = setConflict(key, 'deleted', { diskMtime: null, bufferMtime: record.mtime })
        // Same rule as the stale case below: no dialog will appear for a buffer the
        // pane is not showing, so the news needs its own line — one, since a path that
        // stays gone stamps only once.
        if (fresh && get().active !== key) {
          notices().notice(
            'warn',
            `${record.path} was deleted on disk while its unsaved buffer is open here`,
            record.path,
          )
        }
      }
      return
    }

    const diskMtime = probe.mtime ?? null
    if (diskMtime === null) return // nothing to compare against
    const current = fileRecordFor(key)
    if (!current) return

    if (current.mtime === null) {
      // No token of our own (an old record, or a read that carried no mtime): adopt the
      // disk's as the baseline rather than inventing a change.
      fileChange(key, (item) => ({ ...item, mtime: diskMtime }))
      return
    }

    if (Math.abs(diskMtime - current.mtime) <= MTIME_EPSILON) {
      // Matches, so the world moved on without this buffer — or a save of ours did.
      // Either way the flags from an earlier tick are now false.
      fileChange(key, (item) => ({
        ...item,
        deleted: false,
        stale: false,
        size: probe.size ?? item.size,
        ...(item.conflict === 'stale' || item.conflict === 'deleted'
          ? { conflict: null, conflictDetail: null }
          : {}),
      }))
      // The same silence for the warning this buffer may be carrying: the disk agrees
      // again, so the news is over. Only the `warn` line goes — a save refusal about
      // this path is still true (the buffer is still unsaved), and eating it would hide
      // the reason the dot is there.
      notices().dismissForPath(current.path, 'warn')
      return
    }

    if (!current.dirty) {
      // Nothing to lose: the buffer is the disk's copy character for character, so
      // re-reading it is free and it resets the baseline.
      fileChange(key, (item) => ({ ...item, deleted: false, stale: false }))
      const reloaded = await reloadFile(current.path)
      if (!reloaded) {
        // The read back failed (it outgrew the cap, it went away between the stat and
        // here). Following the disk is what made silence honest, so a buffer that could
        // not follow it gets the marker instead — without a conflict, since nothing of
        // the user's is at stake.
        fileChange(key, (item) => ({ ...item, stale: true }))
      }
      return
    }

    // The dangerous cell: the disk moved and this buffer has edits. Marked, and
    // answered only by the user.
    const fresh = setConflict(key, 'stale', { diskMtime, bufferMtime: current.mtime, stale: true })
    // A conflict about the buffer on screen is answered by the pane's dialog, so it
    // raises no notice (a refusal line behind a modal is noise). About a buffer the
    // user is *not* looking at, no dialog will appear, so this is the only copy of the
    // news — one line, because a disk that stays moved stamps once.
    if (fresh && get().active !== key) {
      notices().notice(
        'warn',
        `${current.path} changed on disk while its unsaved buffer is open here`,
        current.path,
      )
    }
  }

  // Concurrent calls join the running request (the pattern the git query uses): a tick
  // landing while one is in flight has nothing new to ask.
  let probeInflight: Promise<void> | null = null

  // A broken poll is a 5 s loop, so it must report once, not once per tick.
  // `probeError` is both the pane's own line (it clears when the probe recovers) and
  // the latch: a failure arriving while it is already set is the same continuing
  // episode, so it stays silent. The notice is the copy for a user whose eyes are on
  // the tree rather than on the pane.
  function reportProbeFailure(reason: string): void {
    const isNewEpisode = get().probeError === null
    const text = `Could not check the open files against disk: ${reason}`
    set({ probeError: text })
    if (isNewEpisode) notices().notice('warn', text)
  }

  async function probeOpenFiles(): Promise<void> {
    if (!probeIsUseful()) return
    if (probeInflight) {
      await probeInflight
      return
    }

    const records = get().open.filter((item) => item.kind === 'file')
    const paths = records.map((item) => item.path)

    const run = (async () => {
      try {
        const answers = new Map<string, FsStatEntry>()
        for (const entry of await statFsPaths(root(), paths)) answers.set(entry.path, entry)
        for (const record of records) {
          // The buffer may have closed while this request was out — a tab the user
          // closed, or a workspace switch that closed them all. An answer about a path
          // no buffer holds open any more is a reply about the past, and applying it
          // would warn about work that is already gone.
          if (!get().open.some((item) => item.key === record.key)) continue
          const probe = answers.get(record.path)
          if (!probe) continue // the answer did not name it: leave it alone
          await applyProbeAnswer(record.key, probe)
        }
        // A good answer ends the failure, and with it the latch: the next break is a
        // new episode and gets its one `warn` again.
        set({ probeError: null })
      } catch (exc) {
        // A refused or failed probe is not evidence that files changed: no record
        // moves, and the pane says the probe itself is what failed.
        reportProbeFailure(
          exc instanceof EndpointRefusal
            ? describeRefusal(exc.body, `the request was refused (${exc.status})`)
            : 'the API could not be reached',
        )
      } finally {
        probeInflight = null
      }
    })()

    probeInflight = run
    await run
    syncConflict()
  }

  // -- the conflict on screen -------------------------------------------------

  // The one conflict on screen: the active tab's, or none. A stale buffer in the tenth
  // chip carries its marker without shouting over the buffer being edited, and a
  // conflict's compare tab shows no dialog — a modal would cover the two sides the
  // user opened it to read.
  //
  // An already-published conflict is *not* republished: the probe calls this on every
  // tick, and re-issuing the same object would re-open a dialog the user just
  // dismissed. Only a change of subject, of kind or of `raisedAt` is news.
  function syncConflict(): void {
    const active = get().open.find((item) => item.key === (get().active ?? ''))
    const current = get().conflict
    if (!active || active.kind !== 'file' || !active.conflict) {
      if (current) set({ conflict: null })
      return
    }
    const raisedAt = active.conflictAt
    if (
      current &&
      current.key === active.key &&
      current.kind === active.conflict &&
      current.raisedAt === raisedAt
    ) {
      return
    }
    const next: ConflictOnScreen = {
      key: active.key,
      kind: active.conflict,
      diskMtime: active.conflictDetail?.diskMtime ?? null,
      raisedAt,
    }
    set({ conflict: next })
    // Publishing is what opens the pane's dialog, and a notice behind a modal is noise:
    // the warning this buffer raised while the user was elsewhere is answered here, by
    // the answer set itself.
    notices().dismissForPath(active.path, 'warn')
  }

  // Turning the dialog down without answering: the record keeps its conflict (marker,
  // edits and all), only the modal stops. `raisedAt` is the identity of this news, so
  // the same conflict stays down and a *new* one — the disk moving again, or a focus
  // round-trip — is news again.
  function dismissConflict(): void {
    const conflict = get().conflict
    if (conflict) set({ conflictDismissedAt: conflict.raisedAt })
  }

  // Ask again, on purpose: the marker on a dismissed conflict's chip. It re-stamps the
  // conflict, which is what makes the answer set reachable a second time without a
  // watcher nagging about it.
  function raiseConflict(key: string): void {
    const record = fileRecordFor(key)
    if (!record?.conflict) return
    const raisedAt = Date.now()
    fileChange(key, (item) => ({ ...item, conflictAt: raisedAt }))
    set({
      conflictDismissedAt: 0,
      conflict: {
        key: record.key,
        kind: record.conflict,
        diskMtime: record.conflictDetail?.diskMtime ?? null,
        raisedAt,
      },
    })
  }

  // A resolved conflict has no comparison left to show: the two sides are the same text
  // again, so the tab a Compare opened goes away with the answer. Only a
  // conflict-sourced diff tab is touched — a git diff tab of the same path is the
  // user's own and says something else.
  function dropConflictDiff(path: string): void {
    const record = diffRecordFor(path)
    if (record?.source === 'conflict') get().closeTab(diffKeyFor(path))
  }

  // Compare: a diff tab of *my buffer* against the disk as it is now — the opposite
  // polarity of a git diff tab (there the right side is also disk), which is why the
  // record carries `source: 'conflict'` and the pane's note line says which is which.
  // The disk side is re-read rather than trusted from the probe, which only answers
  // mtime/size. Choosing what survives is the human's; this is a view, not a merge.
  async function openConflictedDiff(key: string): Promise<DiffRecord | null> {
    const record = fileRecordFor(key)
    if (!record) return null
    let disk: { text: string; language: string } | null = null
    try {
      const body = await readFsFile(root(), record.path)
      if (!body.binary) disk = { text: body.text ?? '', language: body.language ?? record.language }
    } catch {
      disk = null
    }
    if (!disk) {
      // Gone, denied, oversized or unreadable: say which, rather than opening a diff
      // whose left side silently claims to be empty.
      set({
        message: {
          path: record.path,
          tone: 'error',
          text: 'Could not read the copy on disk to compare against.',
        },
      })
      return null
    }

    const diffRecord = conflictDiffRecord(record.path, disk, record.text)
    // One diff tab per path: an open git-diff tab of the same file is *replaced* rather
    // than left beside it, because the two would say opposite things about the same
    // pair of texts.
    const existing = diffRecordFor(record.path)
    if (existing) {
      set((state) => ({
        open: state.open.map((item) => (item.key === existing.key ? diffRecord : item)),
      }))
    } else {
      set((state) => ({ open: [...state.open, diffRecord] }))
    }
    set({ active: diffRecord.key, message: null })
    syncConflict()
    return diffRecord
  }

  return {
    saveFile,
    saveAllDirty,
    reloadFile,
    probeOpenFiles,
    applyProbeAnswer,
    syncConflict,
    raiseConflict,
    dismissConflict,
    openConflictedDiff,
    dropConflictDiff,
  }
}
