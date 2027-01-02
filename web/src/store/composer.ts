// The composer's own input state: the draft, the images picked for the next
// message, the strip of messages no turn has carried yet, and where the recall
// walk stands.
//
// This is **session state, not view state**: it outlives a request and it is not
// stored on the server. What stays local to the component is only which dialog is
// open and which bullet was clicked.
//
// The strip is never part of the conversation: nothing that reads `messages` sees
// a row, and only a flush or a Restart empties it. Rows are addressed by **id**,
// never by position — a position stops being a handle as soon as a row can be
// dropped — and the id is the transcript's own message id, so a row that is
// flushed keeps the handle its card will subscribe by.
//
// The image budget spans the strip **and** the composer, and it is spent as an
// image is attached, never at flush time: a refusal that arrived after the flush
// would reach the user after they had written everything. The rule itself is the
// schema in `shared/api/schema/chat.ts`, not a comment here.

import { create } from 'zustand'

import { MAX_FLUSH_IMAGES } from '../shared/api/schema/chat'
import { tr } from '../shared/i18n'
import { nextMessageId, type ChatImage, type UserMessage } from '../shared/domain/chat-message'
import type { RecallWalk } from '../features/workbench/composer/recall-walk'

/** One row of the strip: a user message, whose id is the handle rows are removed by. */
export type StagedRow = UserMessage

export interface ComposerSnapshot {
  /** What the textarea holds, exactly as typed. */
  draft: string
  /**
   * The draft as the preview renders it: trimmed, and written on the preview's
   * own debounce, so a keystroke does not re-cut markdown. The preview renders
   * this text through the same renderer a sent turn uses, so what is previewed is
   * exactly what is sent.
   */
  previewRaw: string
  /** Images picked for the next message, in attachment order. */
  pendingImages: ChatImage[]
  /** The strip, in flush order. */
  staged: StagedRow[]
  /** Where the recall walk stands, or null when no walk is under way. */
  recall: RecallWalk | null
  /** Rises on every "focus the draft" ask, so the composer can tell one from
   * another even when two asks land with the same value in between. */
  focusRequest: number
}

interface ComposerActions {
  setDraft: (draft: string) => void
  /** The preview's own writer, so the debounce has exactly one owner. */
  setPreviewRaw: (raw: string) => void
  addImage: (image: ChatImage) => void
  /** Drops one image by its position; a position the list no longer holds touches nothing. */
  removeImage: (index: number) => void
  clearImages: () => void
  appendDraft: (text: string) => void
  /** What a stage takes off the composer: its text and its images, never the strip. */
  clearDraftAndImages: () => void
  /** Moves the draft (with its images) to the end of the strip. */
  addStagedRow: (raw: string, images?: ChatImage[]) => StagedRow
  /** Rows joined to the front of the strip, in order — the edit gesture's shape. */
  prependStagedRows: (rows: { raw: string; images?: ChatImage[] }[]) => void
  removeStagedRow: (id: string) => void
  /** Moves one row back into the composer: its text becomes the draft, its images join the list. */
  pullBackStagedRow: (id: string) => void
  /** The draft as the enhance ask must hand over it: the message, or empty. */
  trimmedDraft: () => string
  setStaged: (rows: StagedRow[]) => void
  clearStaged: () => void
  /** The walk's own writers: one chord moves it, one ends it. */
  setRecall: (walk: RecallWalk | null) => void
  endRecall: () => void
  /** Asks the composer's field to take the keyboard. A counter, not a flag, so a
   * second ask while it already holds focus is still an ask the field answers. */
  requestDraftFocus: () => void
  /** The composer half of Restart: the draft, the images and the strip go with the thread. */
  clear: () => void
}

export type ComposerStore = ComposerSnapshot & ComposerActions

/** The images a set of rows carries. */
export function rowImageCount(rows: readonly StagedRow[]): number {
  return rows.reduce((total, row) => total + row.images.length, 0)
}

/**
 * The images one flush would carry: every staged row's, in strip order, plus the
 * composer's own. The budget bounds exactly this count.
 */
export function flushImageCount(
  pendingImages: readonly ChatImage[],
  staged: readonly StagedRow[],
): number {
  return pendingImages.length + rowImageCount(staged)
}

/**
 * Whether one more image still fits the turn, and the sentence that says why it
 * does not. Asked **as the image is picked**, never at flush time.
 */
export function imageBudgetRefusal(
  pendingImages: readonly ChatImage[],
  staged: readonly StagedRow[],
): string | null {
  const wouldBe = flushImageCount(pendingImages, staged) + 1
  if (wouldBe <= MAX_FLUSH_IMAGES) return null
  return tr('workbench.composer.imageBudget', { wouldBe, max: MAX_FLUSH_IMAGES })
}

export const useComposerStore = create<ComposerStore>()((set, get) => ({
  draft: '',
  previewRaw: '',
  pendingImages: [],
  staged: [],
  recall: null,
  focusRequest: 0,

  setDraft: (draft) => set({ draft }),
  setPreviewRaw: (previewRaw) => set({ previewRaw }),

  addImage: (image) => set((state) => ({ pendingImages: [...state.pendingImages, image] })),

  removeImage: (index) =>
    set((state) =>
      index < 0 || index >= state.pendingImages.length
        ? {}
        : { pendingImages: state.pendingImages.filter((_, at) => at !== index) },
    ),

  clearImages: () => set({ pendingImages: [] }),

  // A memory bullet joins the draft with a blank line between the two, so the
  // appended text reads as its own paragraph rather than as the end of one.
  appendDraft: (text) => {
    if (!text) return
    const existing = get().draft
    set({ draft: existing.trim() ? `${existing}\n\n${text}` : text })
  },

  // The preview goes with the draft: a stage empties the field, and a mirror of a
  // draft that is no longer there would be a second copy of a message that is now
  // a strip row.
  clearDraftAndImages: () => set({ draft: '', previewRaw: '', pendingImages: [] }),

  addStagedRow: (raw, images = []) => {
    const row: StagedRow = {
      id: nextMessageId(),
      role: 'user',
      raw,
      streaming: false,
      images: images.map((image) => ({ ...image })),
    }
    set((state) => ({ staged: [...state.staged, row] }))
    return row
  },

  prependStagedRows: (rows) =>
    set((state) => ({
      staged: [
        ...rows.map((row) => ({
          id: nextMessageId(),
          role: 'user' as const,
          raw: row.raw,
          streaming: false,
          images: (row.images ?? []).map((image) => ({ ...image })),
        })),
        ...state.staged,
      ],
    })),

  removeStagedRow: (id) =>
    set((state) =>
      state.staged.some((row) => row.id === id)
        ? { staged: state.staged.filter((row) => row.id !== id) }
        : {},
    ),

  // The image budget is deliberately **not** re-checked here: these are the same
  // images changing hands, not new ones being attached.
  pullBackStagedRow: (id) =>
    set((state) => {
      const row = state.staged.find((candidate) => candidate.id === id)
      if (!row) return {}
      return {
        staged: state.staged.filter((candidate) => candidate.id !== id),
        draft: row.raw,
        pendingImages: [...state.pendingImages, ...row.images.map((image) => ({ ...image }))],
      }
    }),

  // The message the enhance ask is handed: what the field holds, with the padding
  // around it taken off. Empty when there is nothing to rewrite, which is what the
  // button's own gate reads.
  trimmedDraft: () => get().draft.trim(),

  setStaged: (staged) => set({ staged }),
  clearStaged: () => set({ staged: [] }),

  setRecall: (recall) => set({ recall }),
  endRecall: () => set({ recall: null }),

  // The composer owns how it takes the keyboard; this is only the ask.
  requestDraftFocus: () => set((state) => ({ focusRequest: state.focusRequest + 1 })),

  // The walk goes with the rest: a send, a Restart and a lot's between-task wipe
  // all end it, and none of those call sites has to know it exists.
  clear: () => set({ draft: '', previewRaw: '', pendingImages: [], staged: [], recall: null }),
}))
