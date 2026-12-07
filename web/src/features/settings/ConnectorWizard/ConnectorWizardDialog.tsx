// The connector wizard's dialog: **one** modal for both tool families, walking
// choose → prepare → apply. It is mounted once, at the app shell beside the other
// app-level dialogs, so a tab switch never closes it and neither panel owns it.
//
// It decides **nothing**. Every sentence, every disabled state and every verdict is
// a plain function from `shared/domain/wizard-rules`, assembled by
// `use-wizard-section`; this file turns those answers into pages and buttons. What
// it owns is presentation — which page is on screen, how a candidate row is laid
// out — plus the two things that are only ever a click: copy (which changes the
// clipboard alone) and hand-over (which fills the composer's draft and nothing
// else).
//
// There is deliberately **no** control that writes: no save, no "remember", no
// apply-to-file, no restart, no toggle. The restart is a *sentence* pointing at the
// panel's own button, because the app reads a declaration only at start-up. And
// there is no free-text field anywhere: neither list offers "none of these", so an
// unmatched need is one sentence and the end of the road — the wizard never
// degrades into the JSON editor it exists to replace.
//
// The snippet is **text**: a `<pre>`/`<code>` pair, because plain text is the
// honest default for JSON a user is about to paste into a file. Nothing here
// renders markup.
//
// Focus goes where a keyboard user expects it: on the list they are choosing from,
// then on the page's own action. A control that already holds it is left alone, so
// a press never pulls the caret back.

import { useEffect, useRef } from 'react'
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Typography,
} from '@mui/material'

import { PAGE_APPLY, PAGE_CHOOSE, PAGE_PREPARE } from '../../../shared/domain/wizard-rules'
import { tr } from '../../../shared/i18n'
import { candidateRow, useWizardStore, type WizardCandidate } from '../../../store/wizard'
import { useWizardActions, useWizardSection, type WizardSection } from './use-wizard-section'

/** The control a page is *for*: the first live one of these takes the focus when
 * the page changes, and a page whose step is still in flight has none, so nothing
 * moves until the answer arrives. */
const FOCUSABLE = '[data-wizard-focus]:not([disabled])'

/** One line of a page's body, in the quiet tone every explanatory line uses. */
function Line({ testId, text }: { testId?: string; text: string }) {
  return (
    <Typography
      {...(testId ? { 'data-testid': testId } : {})}
      component="p"
      variant="body2"
      color="text.secondary"
      sx={{ overflowWrap: 'anywhere' }}
    >
      {text}
    </Typography>
  )
}

/** A list of lines, one each — the loader's notes, the member's decisions. */
function Lines({ testId, lines }: { testId: string; lines: readonly string[] }) {
  if (!lines.length) return null
  return (
    <Box
      data-testid={testId}
      component="ul"
      sx={{ m: 0, pl: 2, display: 'grid', gap: 0.25, overflowWrap: 'anywhere' }}
    >
      {lines.map((line) => (
        <Box key={line} component="li">
          <Typography component="span" variant="body2" color="text.secondary">
            {line}
          </Typography>
        </Box>
      ))}
    </Box>
  )
}

/** The member, as text. The block is exactly what the payload answered, which is
 * what the user pastes — so it is text, never markup, and it holds no control. */
function MemberBlock({ testId, text }: { testId: string; text: string | null }) {
  if (!text) return null
  return (
    <Box
      data-testid={testId}
      component="pre"
      sx={{
        m: 0,
        p: 1,
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: 1,
        bgcolor: 'background.default',
        fontFamily: 'mono.fontFamily',
        fontSize: '0.8rem',
        whiteSpace: 'pre-wrap',
        overflowWrap: 'anywhere',
      }}
    >
      <Box component="code" sx={{ fontFamily: 'inherit' }}>
        {text}
      </Box>
    </Box>
  )
}

/** Page 1 — choose. The same page for both families; only the list's source
 * differs. The list scrolls; nothing else on the page does. */
function ChoosePage({
  candidates,
  selected,
  onChoose,
}: {
  candidates: readonly WizardCandidate[]
  selected: WizardCandidate | null
  onChoose: (candidate: WizardCandidate) => void
}) {
  return (
    <Box
      data-testid="wizard-candidates"
      component="ul"
      aria-label={tr('settings.wizard.candidatesAria')}
      sx={{
        m: 0,
        p: 0,
        listStyle: 'none',
        display: 'grid',
        gap: 0.5,
        maxHeight: 320,
        overflowY: 'auto',
      }}
    >
      {candidates.map((candidate) => {
        const shown = candidateRow(candidate)
        // The chosen mark is object identity, so this file never compares an id.
        const chosen = candidate === selected
        return (
          <Box key={candidate.id} component="li">
            {/* A toggle button, because choosing is the action: the row is the
                target, and `aria-pressed` is the one selection state it carries.
                Tab walks the list and Enter or Space chooses, which is the keyboard
                contract a plain button already has. */}
            <Button
              data-testid="wizard-candidate"
              data-wizard-focus=""
              fullWidth
              variant={chosen ? 'contained' : 'outlined'}
              aria-pressed={chosen}
              onClick={() => onChoose(candidate)}
              sx={{
                display: 'block',
                textAlign: 'left',
                textTransform: 'none',
                whiteSpace: 'normal',
                py: 0.75,
              }}
            >
              <Stack spacing={0.25}>
                <Typography
                  data-testid="wizard-candidate-name"
                  variant="body2"
                  sx={{ fontWeight: 600 }}
                >
                  {shown.name}
                </Typography>
                {/* The one line under the name: what the connector is good for
                    (catalogue) or the evidence the proposal rests on (LSP). */}
                {shown.line ? (
                  <Typography
                    data-testid="wizard-candidate-line"
                    variant="body2"
                    color="text.secondary"
                    sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
                  >
                    {shown.line}
                  </Typography>
                ) : null}
              </Stack>
            </Button>
          </Box>
        )
      })}
    </Box>
  )
}

/** Page 2 — prepare. The complete member this machine and this folder get, the
 * readiness pair, the install line, the per-platform lines and one decision line
 * each — so the reasoning that shaped the member is visible rather than summarised
 * away. */
function PreparePage({ section }: { section: WizardSection }) {
  const actions = useWizardActions()
  return (
    <Stack data-testid="wizard-page-prepare" spacing={1} sx={{ maxHeight: 360, overflowY: 'auto' }}>
      <MemberBlock testId="wizard-member" text={section.member} />

      {/* The readiness pair, with the line that has to be run beside it. A
          `not installed` candidate is present and flagged, never dropped — and the
          hand-over only ever fills the draft. */}
      {section.readiness || section.installText ? (
        <Stack
          data-testid="wizard-install"
          direction="row"
          spacing={1}
          sx={{ alignItems: 'center', flexWrap: 'wrap' }}
        >
          {section.readiness ? (
            <Typography data-testid="wizard-readiness" variant="body2" sx={{ fontWeight: 600 }}>
              {section.readiness}
            </Typography>
          ) : null}
          {section.installText ? (
            <Typography
              data-testid="wizard-install-line"
              component="code"
              variant="body2"
              sx={{ fontFamily: 'mono.fontFamily', overflowWrap: 'anywhere' }}
            >
              {section.installText}
            </Typography>
          ) : null}
          {section.installButton.disabled ? null : (
            <Button
              data-testid="wizard-hand-over"
              size="small"
              color="inherit"
              aria-label={section.installButton.label}
              title={section.installButton.label}
              onClick={actions.handOver}
            >
              {section.installButton.label}
            </Button>
          )}
        </Stack>
      ) : null}

      {/* The lines that differ per platform, so a Windows user is not handed a
          POSIX command with no way of knowing. */}
      <Lines
        testId="wizard-platform-lines"
        lines={section.platformLines.map((row) => `${row.platform}: ${row.line}`)}
      />

      {/* What the loader says about this member — the same words the panel would
          show after a restart, so a refusal is read *here*. */}
      {section.verdict ? <Line testId="wizard-verdict" text={section.verdict} /> : null}
      <Lines testId="wizard-notes" lines={section.verdictNoteLines} />

      {/* Anything platform- or project-specific the member had to decide, one line
          each. */}
      <Lines testId="wizard-decisions" lines={section.decisions} />
    </Stack>
  )
}

/** Page 3 — apply. The member **verbatim** in a read-only block, the copy action as
 * the primary button, then the loader's verdict and warnings, the declaration
 * file's path and the restart sentence. */
function ApplyPage({ section }: { section: WizardSection }) {
  const actions = useWizardActions()
  return (
    <Stack data-testid="wizard-page-apply" spacing={1} sx={{ maxHeight: 420, overflowY: 'auto' }}>
      <MemberBlock testId="wizard-snippet" text={section.snippet} />

      <Stack data-testid="wizard-primary" direction="row">
        <Button
          data-testid="wizard-copy"
          data-wizard-focus=""
          variant="contained"
          disabled={section.copyButton.disabled}
          aria-label={section.copyButton.label}
          title={section.copyButton.label}
          onClick={actions.copy}
        >
          {section.copyButton.label}
        </Button>
      </Stack>

      {section.verdict ? <Line testId="wizard-verdict" text={section.verdict} /> : null}
      <Lines testId="wizard-notes" lines={section.verdictNoteLines} />
      {section.duplicate ? (
        <Typography data-testid="wizard-warning" component="p" variant="body2" color="warning.main">
          {section.duplicate}
        </Typography>
      ) : null}
      {section.valueWarning ? (
        <Typography data-testid="wizard-warning" component="p" variant="body2" color="warning.main">
          {section.valueWarning}
        </Typography>
      ) : null}

      {/* The absolute path of the declaration file this member belongs in — from
          the payload, never spelled here. */}
      {section.declarationPath ? (
        <Stack
          data-testid="wizard-path"
          direction="row"
          spacing={1}
          sx={{ alignItems: 'baseline', overflowWrap: 'anywhere' }}
        >
          <Typography variant="body2" color="text.secondary">
            {tr('settings.wizard.declarationFile')}
          </Typography>
          <Typography
            component="code"
            variant="body2"
            sx={{ fontFamily: 'mono.fontFamily', overflowWrap: 'anywhere' }}
          >
            {section.declarationPath}
          </Typography>
        </Stack>
      ) : null}

      {/* A file that does not exist yet: the sentence names the path to create, and
          the block above is still a **member**, never a whole file. */}
      {section.missingFile ? <Line testId="wizard-missing" text={section.missingFile} /> : null}

      {/* The app reads a declaration only at start-up, so a restart is what applies
          the member — the panel's own button, not one of ours. */}
      <Line testId="wizard-restart" text={section.restart} />
    </Stack>
  )
}

export function ConnectorWizardDialog() {
  const section = useWizardSection()
  const actions = useWizardActions()
  const paper = useRef<HTMLDivElement | null>(null)

  // Focus lands on the first live focusable control of the page, so a keyboard user
  // is one keystroke from what the page is for. Focus already sitting on such a
  // control is left alone, and a page whose step is still in flight (nothing is
  // live yet) keeps it where it is, so the answer arriving moves nothing.
  const { open, page, candidates, selected, prepared, loading } = section
  useEffect(() => {
    if (!open) return
    const root = paper.current
    if (!root) return
    const live = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE))
    if (!live.length) return
    const active = document.activeElement
    if (active instanceof HTMLElement && live.includes(active)) return
    live[0]?.focus()
  }, [open, page, candidates, selected, prepared, loading])

  return (
    <Dialog
      open={section.open}
      onClose={actions.close}
      aria-labelledby="wizard-title"
      data-testid="wizard-dialog"
      // The dimmed area the user clicks to leave is a named slot rather than a
      // Material class: `Close` is a verb the card owns, and a spec has to reach
      // the gesture. The `paper` slot carries the ref the focus rule reads.
      slotProps={{
        backdrop: { 'data-testid': 'wizard-backdrop' },
        paper: { ref: paper },
      }}
      maxWidth="sm"
      fullWidth
    >
      {/* The card's title is the button's own name: the dialog is the walk that
          button starts, and a title spelled here would be one more string to
          drift. */}
      <DialogTitle id="wizard-title" data-testid="wizard-title">
        {section.title}
      </DialogTitle>
      <DialogContent>
        {/* The header line: whose reasoning the wizard spends and on what. Three
            names and no number: nothing in this dialog shows a token count, a cost
            or a timing. */}
        {section.header ? <Line testId="wizard-header" text={section.header} /> : null}

        {/* The step in flight, as one status line — never a token stream: the
            wizard's calls are non-streaming by construction. It sits at the top of
            the page area, where the answer will arrive. */}
        {section.waiting ? (
          <Typography
            data-testid="wizard-waiting"
            component="p"
            variant="body2"
            role="status"
            color="text.secondary"
          >
            {section.waiting}
          </Typography>
        ) : null}

        {section.page === PAGE_CHOOSE ? (
          <ChoosePage
            candidates={section.candidates}
            selected={section.selected}
            onChoose={(candidate: WizardCandidate) => useWizardStore.getState().select(candidate)}
          />
        ) : null}
        {section.page === PAGE_PREPARE ? <PreparePage section={section} /> : null}
        {section.page === PAGE_APPLY ? <ApplyPage section={section} /> : null}
      </DialogContent>

      <DialogActions>
        {/* **The dialog's one message**: its text and its role are the rules
            module's answer, so nothing competing with it is assembled here. */}
        <Typography
          data-testid="wizard-message"
          component="p"
          variant="body2"
          role={section.message.role}
          aria-live="polite"
          sx={{ flex: 1, minWidth: 0, m: 0, overflowWrap: 'anywhere' }}
        >
          {section.message.text}
        </Typography>
        {/* A failed step is answered by pressing again: one more attempt at that
            step, and nothing else. */}
        {section.failure && !section.loading ? (
          <Button
            data-testid="wizard-retry"
            size="small"
            color="inherit"
            onClick={actions.pressAgain}
          >
            {tr('settings.wizard.tryAgain')}
          </Button>
        ) : null}
        <Button data-testid="wizard-close" size="small" color="inherit" onClick={actions.close}>
          {tr('settings.wizard.close')}
        </Button>
        {/* Page 3 holds no "continue": everything it prints came with the prepared
            answer. Neither does the stop, which is the end of the road. */}
        {section.page !== PAGE_APPLY && !section.stopped ? (
          <Button
            data-testid="wizard-continue"
            data-wizard-focus=""
            size="small"
            variant="contained"
            disabled={section.continueButton.disabled}
            aria-label={section.continueButton.label}
            title={section.continueButton.label}
            onClick={actions.next}
          >
            {tr('settings.wizard.continue')}
          </Button>
        ) : null}
      </DialogActions>
    </Dialog>
  )
}
