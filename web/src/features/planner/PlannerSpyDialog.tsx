// The Planner's spy window: the running lot's trace, named above the output.
//
// It is a wire trace and nothing else: every frame is the server's own JSON text,
// one per line, in the order it arrived, in a monospaced area. No Markdown is
// rendered from it, no frame is re-serialised, reordered or dropped, and the cap is
// the server's — the window only paints the `dropped` count it is sent.
//
// Every line holds its height, so a field that arrives late — or never — never
// resizes the window, and the trace area scrolls on its own so the dialog's own
// container never does.
//
// The window tails the run: while it is up and the lot runs it follows the trace on
// the tick the background status dialog polls on, and once the lot ends the last
// frames stay on screen while the status line says how it ended.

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
import { useQuery } from '@tanstack/react-query'

import { mono } from '../../app/theme/mono'
import { backgroundTraceQuery } from '../../shared/api/background'
import { useTranslation } from '../../shared/i18n'
import { BACKGROUND_POLL_MS } from '../../store/background'
import { usePlannerStore } from '../../store/planner'
import { useWorkspaceStore } from '../../store/workspace'
import type {
  BatchBackgroundLotStatus,
  BatchBackgroundTraceFrame,
} from '../../shared/api/schema/batch'

// The ending's own sentence, spelled the way the background status dialog spells it.
const ENDING_LABEL: Record<Exclude<BatchBackgroundLotStatus, 'running'>, string> = {
  stopped: 'workbench.batchEnding.stopped',
  failed: 'workbench.batchEnding.failed',
  aborted: 'workbench.batchEnding.aborted',
  finished: 'workbench.batchEnding.finished',
}

/** A head line, and the dropped band: the height is held whether or not the line
 * holds text, so nothing arriving later moves what is already there. */
const SLOT = { minHeight: '1.5rem' }

/** The trace area: a fixed window onto the frames that scrolls on its own, so the
 * dialog never resizes and its own container never scrolls. */
const OUTPUT = { height: '18rem', overflowY: 'auto' }

/** The toolbar's spy icon, so closing the window gives the focus back to it. */
const SPY_ICON = '[data-testid="planner-toolbar-spy"]'

/** The frames as raw text: one line per frame, in the order given, each line the
 * frame's own `text` — untouched, so React's escaping is the whole of its handling. */
function traceText(frames: BatchBackgroundTraceFrame[]): string {
  return frames.map((frame) => frame.text).join('\n')
}

/** One head field: its name, then its value in a slot of its own — an empty value
 * leaves the slot empty instead of dropping the line. */
function Field({ label, testId, value }: { label: string; testId: string; value: string }) {
  return (
    <Stack direction="row" spacing={1} sx={SLOT}>
      <Typography component="span" variant="caption" color="text.secondary">
        {label}
      </Typography>
      <Typography component="span" variant="caption" data-testid={testId}>
        {value}
      </Typography>
    </Stack>
  )
}

export function PlannerSpyDialog() {
  const { t } = useTranslation()
  const folder = useWorkspaceStore((state) => state.workspace)
  const booted = useWorkspaceStore((state) => state.booted)
  const prompt = usePlannerStore((state) => state.spyPrompt)
  const closeSpyPrompt = usePlannerStore((state) => state.closeSpyPrompt)

  // The tail: one read while the window is up, then the same tick the background
  // status dialog polls on — and only while the lot still runs, so the tail stops
  // the moment it is over. Nothing is asked behind a closed window.
  const read = useQuery({
    ...backgroundTraceQuery(folder),
    enabled: prompt !== null && booted,
    refetchInterval: (query) => {
      const answer = query.state.data
      return answer?.present === true && answer.status === 'running' ? BACKGROUND_POLL_MS : false
    },
  })

  // The answer, and the trace it holds — null while the read is on its way, and for
  // the answer that says this workspace holds none.
  const answer = read.data
  const payload = answer?.present === true ? answer : null

  // One line only, in place: the counter while the lot runs, the ending once it
  // does not — the last answer's frames are what the window keeps showing.
  const statusLine =
    payload === null
      ? ''
      : payload.status === 'running'
        ? `${Math.min(payload.currentTaskPosition ?? 0, payload.taskTotal)}/${payload.taskTotal} ${t('workbench.batch.task')}`
        : t(ENDING_LABEL[payload.status])

  // Closing hands the focus back to the icon that raised the window: once the modal
  // unmounts, focus would otherwise fall to the body.
  const raised = useRef(false)
  useEffect(() => {
    if (prompt !== null) {
      raised.current = true
      return
    }
    if (!raised.current) return
    raised.current = false
    document.querySelector<HTMLButtonElement>(SPY_ICON)?.focus()
  }, [prompt])

  return (
    <Dialog
      open={!!prompt}
      onClose={() => closeSpyPrompt()}
      aria-labelledby="planner-spy-title"
      aria-describedby="planner-spy-subject"
      data-testid="planner-spy-dialog"
    >
      <DialogTitle id="planner-spy-title" data-testid="planner-spy-title">
        {t('planner.spyDialog.title')}
      </DialogTitle>
      <DialogContent>
        <Stack spacing={1} sx={{ width: 'min(80vw, 44rem)' }}>
          {/* What is being watched, then how the run stands. */}
          <Stack id="planner-spy-subject" spacing={0.5}>
            <Field
              label={t('planner.spyDialog.specification')}
              testId="planner-spy-specification"
              value={prompt?.title ?? ''}
            />
            <Field
              label={t('planner.spyDialog.lot')}
              testId="planner-spy-lot"
              value={payload?.lot ?? ''}
            />
            <Field
              label={t('planner.spyDialog.workspace')}
              testId="planner-spy-workspace"
              value={payload?.workspace ?? ''}
            />
          </Stack>

          <Typography
            component="p"
            variant="body2"
            color="text.secondary"
            role="status"
            data-testid="planner-spy-status"
            sx={SLOT}
          >
            {statusLine}
          </Typography>

          {/* The band keeps its place, so the note lands without moving the trace. */}
          <Box sx={SLOT}>
            {payload !== null && payload.dropped > 0 ? (
              <Typography
                component="p"
                variant="caption"
                color="text.secondary"
                data-testid="planner-spy-dropped"
              >
                {t('planner.spyDialog.dropped', { count: payload.dropped })}
              </Typography>
            ) : null}
          </Box>

          {/* The raw trace: nothing rendered, nothing summarised. A window whose read
              has not answered yet stays quiet instead of promising an empty box. */}
          <Box
            role="region"
            aria-label={t('planner.spyDialog.outputAria')}
            data-testid="planner-spy-output"
            sx={OUTPUT}
          >
            {answer === undefined ? null : payload === null ? (
              <Typography
                component="p"
                variant="body2"
                color="text.secondary"
                data-testid="planner-spy-no-trace"
              >
                {t('planner.spyDialog.noTrace')}
              </Typography>
            ) : (
              <Typography
                component="pre"
                variant="body2"
                data-testid="planner-spy-frames"
                sx={{ ...mono, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', m: 0 }}
              >
                {traceText(payload.frames)}
              </Typography>
            )}
          </Box>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ justifyContent: 'center' }}>
        <Button color="inherit" data-testid="planner-spy-close" onClick={() => closeSpyPrompt()}>
          {t('planner.spyDialog.close')}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
