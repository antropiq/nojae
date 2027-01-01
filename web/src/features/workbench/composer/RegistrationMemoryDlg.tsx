// The registration dialog for one memory bullet.
//
// It is opened by a clicked bullet and addressed by the store's **id** — never by
// an index: with no count rule, the position a bullet is drawn at is not a handle
// a write can use. `null` is closed; `NEW_BULLET` is a row the store does not hold
// yet, which is what the empty row's "+" and the dialog's own "Add bullet" open.
//
// The form decides nothing: the character cap it enforces **as the user types** is
// the read's `caps.contentMaxChars`, and the colour a new bullet starts on is the
// read's `caps.defaultColor`. A cap the read did not answer is enforced by the
// server in the same words, and a refusal's sentence is shown verbatim — the
// client re-spells no rule of its own.
//
// The three verbs are **one Query mutation**: sent once, never retried, and its
// answer re-baselines the cache entry the bullet row reads. A refusal — a stale id's
// 404, an oversized body's 422 — reaches the card as its one message line and keeps
// the card open, so the bytes can be corrected and posted again.
//
// Saving empty content clears the bullet and puts nothing in the draft; saving a
// text appends it, through the composer's own append, which takes the caret back to
// the textarea. "Add bullet" discards the current edits on purpose: it is a new
// bullet, not a second save, and silently overwriting the row being edited would be
// the worse surprise.
//
// Delete asks first: the store copies the whole database before the row goes, but
// the bullet itself is gone from the row, so the confirmation is the one guard. It
// never exists for a bullet that has not been created. The card is mounted only
// while it is open — a closed card would still carry its accessible name.
//
// The form is **keyed by its target**, so moving it from one row to another (which
// is what "Add bullet" does) starts it from that row's bytes. A refresh of the rows
// alone never re-prefills, so it cannot wipe what the user is typing.

import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Box, Button, Dialog, DialogContent, DialogTitle, Stack, Typography } from '@mui/material'
import { useTheme } from '@mui/material/styles'

import { useTranslation } from '../../../shared/i18n'

import {
  addPromptHelper,
  capViolation,
  deletePromptHelper,
  helperSentenceOf,
  newBulletColor,
  savePromptHelper,
} from '../../../store/prompt-helpers'
import type { PromptHelperCaps } from '../../../shared/api/schema/promptHelpers'
import { clientGray, bulletNumber, type Bullet } from './bullet-rules'

/** The form of a row the store does not hold yet. */
export const NEW_BULLET = 'new'

/** What the dialog edits: a row's id, a row that does not exist, or nothing. */
export type BulletTarget = number | typeof NEW_BULLET | null

/** The one write the card can ask for, addressed by the target it was asked from. */
type BulletWrite =
  | { kind: 'add'; color: string; content: string }
  | { kind: 'save'; id: number; color: string; content: string }
  | { kind: 'delete'; id: number }

/** A `<input type="color">` holds a hex triplet, and the store's colours are too. */
function isHexColor(value: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(value)
}

export interface RegistrationMemoryDlgProps {
  /** The row this form edits — `NEW_BULLET` for one that does not exist, `null` = closed. */
  target: BulletTarget
  /** The store's rows, for the position the heading names and the prefill reads. */
  rows: readonly Bullet[]
  /** The bounds the form enforces, exactly as the read answered them. */
  caps: PromptHelperCaps | null
  onClose: () => void
  /** "Add bullet": the form moves to a new row, and what is typed here is dropped. */
  onAdd: () => void
  /** A saved text, appended to the draft (empty content clears the bullet only). */
  onSaved: (content: string) => void
}

export function RegistrationMemoryDlg({
  target,
  rows,
  caps,
  onClose,
  onAdd,
  onSaved,
}: RegistrationMemoryDlgProps) {
  if (target === null) return null

  return (
    <Dialog
      open
      onClose={onClose}
      aria-labelledby="composer-memory-title"
      data-testid="composer-memory-dialog"
      // The dimmed area the user clicks to leave: a named slot, because leaving the
      // card is a verb a spec has to reach.
      slotProps={{ container: { 'data-testid': 'composer-memory-backdrop' } }}
    >
      <BulletForm
        // One form per target: moving the card to another row — or to a new one —
        // rebuilds it from that row's bytes, and nothing else re-prefills it.
        key={String(target)}
        target={target}
        rows={rows}
        caps={caps}
        onClose={onClose}
        onAdd={onAdd}
        onSaved={onSaved}
      />
    </Dialog>
  )
}

function BulletForm({
  target,
  rows,
  caps,
  onClose,
  onAdd,
  onSaved,
}: Omit<RegistrationMemoryDlgProps, 'target'> & { target: number | typeof NEW_BULLET }) {
  const { t } = useTranslation()
  const theme = useTheme()
  const isNew = target === NEW_BULLET
  const row = typeof target === 'number' ? rows.find((entry) => entry.id === target) : undefined
  const startingColor = newBulletColor(caps) ?? clientGray(theme.palette)

  const [content, setContent] = useState(row?.content ?? '')
  const [color, setColor] = useState(row && isHexColor(row.color) ? row.color : startingColor)
  // The cap's sentence, recomputed on every keystroke. It is a separate fact from
  // the store's refusal, and it is the one that holds the verb down.
  const [capError, setCapError] = useState('')

  const write = useMutation({ mutationFn: postBullet })

  // The heading names the bullet by **position**, because that is the number the row
  // draws; a new bullet has none yet, so it is named by what it is. A row the list
  // no longer holds (deleted elsewhere) is named by the count it would have joined.
  const title = isNew
    ? t('workbench.composer.newBulletTitle')
    : t('workbench.composer.bulletTitle', {
        number: bulletNumber(row ? rows.indexOf(row) : rows.length),
      })

  // The card's one message: the cap sentence as it is typed, or the store's refusal,
  // verbatim. Nothing else in the card says anything.
  const message = capError || (write.error ? helperSentenceOf(write.error) : '')
  const overCap = capViolation(content, caps) !== null

  // The cap is enforced **as the user types**, in the read's own number, and a form
  // holding an oversized text cannot be posted at all.
  function editContent(next: string): void {
    setContent(next)
    setCapError(capViolation(next, caps) ?? '')
  }

  async function save(): Promise<void> {
    const saved = content
    try {
      if (isNew) await write.mutateAsync({ kind: 'add', color, content: saved })
      else await write.mutateAsync({ kind: 'save', id: target, color, content: saved })
    } catch {
      // The store's own sentence lands in the card's line; the card stays open so
      // it can be read and the bytes corrected.
      return
    }
    onClose()
    // Saving empty content only clears the bullet — nothing goes into the draft.
    if (saved !== '') onSaved(saved)
  }

  async function remove(): Promise<void> {
    if (isNew || !window.confirm(t('workbench.composer.deleteBulletConfirm'))) return
    try {
      await write.mutateAsync({ kind: 'delete', id: target })
    } catch {
      return
    }
    onClose()
  }

  return (
    <>
      <DialogTitle id="composer-memory-title" data-testid="composer-memory-title">
        {title}
      </DialogTitle>
      <DialogContent dividers>
        <Typography data-testid="composer-memory-caption" variant="body2" sx={{ mb: 1 }}>
          {t('workbench.composer.caption')}
        </Typography>

        {message ? (
          <Typography
            data-testid="composer-memory-error"
            component="p"
            variant="body2"
            role="alert"
            sx={{ color: 'error.main' }}
          >
            {message}
          </Typography>
        ) : null}

        <Box
          component="form"
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
        >
          <Box component="label" sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
            {t('workbench.composer.messageLabel')}
            <textarea
              data-testid="composer-memory-content"
              rows={12}
              value={content}
              placeholder={t('workbench.composer.messagePlaceholder')}
              onChange={(event) => editContent(event.target.value)}
            />
          </Box>
          <Box component="label" sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 1 }}>
            {t('workbench.composer.colorLabel')}
            <input
              data-testid="composer-memory-color"
              type="color"
              value={color}
              onChange={(event) => setColor(event.target.value)}
            />
          </Box>
          <Stack
            direction="row"
            spacing={1}
            data-testid="composer-memory-actions"
            sx={{ mt: 2, justifyContent: 'flex-end' }}
          >
            {/* Never offered for a bullet that has not been created: there is no row
                to remove, and a delete aimed at nothing is a question with no answer. */}
            {!isNew ? (
              <Button
                data-testid="composer-memory-delete"
                size="small"
                color="inherit"
                disabled={write.isPending}
                onClick={() => void remove()}
              >
                {t('workbench.composer.deleteBullet')}
              </Button>
            ) : null}
            <Button
              data-testid="composer-memory-add"
              size="small"
              color="inherit"
              disabled={write.isPending}
              onClick={onAdd}
            >
              {t('workbench.composer.addBulletButton')}
            </Button>
            <Button
              data-testid="composer-memory-cancel"
              size="small"
              color="inherit"
              onClick={onClose}
            >
              {t('workbench.batch.cancel')}
            </Button>
            <Button
              data-testid="composer-memory-save"
              type="submit"
              size="small"
              disabled={write.isPending || overCap}
            >
              {write.isPending
                ? t('workbench.composer.saving')
                : isNew
                  ? t('workbench.composer.add')
                  : t('workbench.composer.save')}
            </Button>
          </Stack>
        </Box>
      </DialogContent>
    </>
  )
}

/** The card's one writer: which route the target implies, and its body. */
function postBullet(input: BulletWrite): Promise<unknown> {
  if (input.kind === 'add') return addPromptHelper(input.color, input.content)
  if (input.kind === 'delete') return deletePromptHelper(input.id)
  return savePromptHelper(input.id, input.color, input.content)
}
