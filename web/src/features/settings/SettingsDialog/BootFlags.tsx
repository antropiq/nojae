// The fourth section: the flags this **run** was started with.
//
// Everything else the Settings dialog edits is live the moment it saves, because
// the store is read afresh at the start of every turn. These lines are the
// exception, and the whole reason the section exists is to say so: they are
// command-line flags of the process, none is written to a file, and booting again
// without one clears it. There is no control here — a flag the dialog could edit
// would be a promise the app cannot keep, and the server has no route that takes
// one.
//
// The numbers are the run's own, read from `GET /api/health`'s `boot` block, which
// is the only place they are readable at all. The endpoint-wait pair also arrives
// on `GET /api/config` as `retryBudget`; that is the **effective** pair the wait
// guard spends, and it is the same two numbers. The health read is the one asked
// here because it carries all of them.
//
// The section is deliberately not a form: it answers *what is this run*, and the
// only verb it offers is the sentence that says how to change it.
//
// The certificate's expiry warning is the one sentence that is not about a flag, and
// it is here because it is a fact of this run: the boot says it once on the console
// that is long gone by the time a browser complains, and the read is polled, so the
// section answers the question without the server console.

import { Box, Stack, Typography } from '@mui/material'

import { useQuery } from '@tanstack/react-query'

import { healthQuery } from '../../../shared/api/queries'
import type { HealthPayload } from '../../../shared/api/schema/health'

/** One flag's line: the option as it is typed on the command line, and the value
 * this run answers with. */
function FlagLine({ option, value }: { option: string; value: string }) {
  return (
    <Stack
      direction="row"
      spacing={1}
      data-testid="boot-flag"
      sx={{ alignItems: 'baseline', py: 0.5 }}
    >
      <Box component="code" sx={{ fontFamily: 'mono.fontFamily', fontSize: '0.85rem' }}>
        {option}
      </Box>
      <Box sx={{ flex: 1 }} />
      <Box
        data-testid="boot-flag-value"
        sx={{ fontFamily: 'mono.fontFamily', fontSize: '0.85rem' }}
      >
        {value}
      </Box>
    </Stack>
  )
}

/** A switch is either on for this run or absent. */
function flagText(on: boolean): string {
  return on ? 'on' : 'off'
}

export function BootFlags() {
  const read = useQuery(healthQuery())
  const boot: HealthPayload['boot'] | undefined = read.data?.boot
  const warning: string | null = read.data?.certificate.warning ?? null

  return (
    // The section fills the dialog frame's body row. Its content is the flags and a
    // sentence, so it never needs to scroll; the note is what wraps, and the frame
    // stays the height the other sections gave it.
    <Box
      data-testid="settings-boot"
      sx={{ display: 'flex', flexDirection: 'column', gap: 1, flex: 1, minHeight: 0 }}
    >
      <Typography variant="body2" color="text.secondary" data-testid="boot-flags-note">
        These are the flags this run was started with. They are not stored anywhere, so nothing here
        can change them: booting the app again with or without a flag is the only way, and every
        other setting in this dialog is live the moment it saves.
      </Typography>

      {/* A failed read says nothing here: the sentence belongs to the dialog's one
          band, which reads the same cache entry. Two copies of one failure is two
          sentences to keep in step. */}
      {boot ? (
        <Box
          sx={{
            border: '1px solid',
            borderColor: 'divider',
            borderRadius: 1,
            p: 1,
          }}
        >
          <FlagLine option="--host" value={boot.host} />
          <FlagLine option="--llm-debug" value={flagText(boot.llmDebug)} />
          <FlagLine option="--network-max-retry" value={String(boot.networkMaxRetry)} />
          <FlagLine option="--network-wait-for" value={String(boot.networkWaitFor)} />
          <FlagLine option="--port" value={String(boot.port)} />
          <FlagLine option="--https" value={flagText(boot.https)} />
        </Box>
      ) : null}

      {/* The row is **reserved**, warning or not: the read is polled, so a run whose
          certificate comes due while the dialog is open must not resize the frame.
          A run with no certificate warning says nothing here. */}
      <Box data-testid="cert-expiry-warning" sx={{ minHeight: 44 }}>
        {warning ? (
          <Typography variant="body2" color="warning.main">
            {warning}
          </Typography>
        ) : null}
      </Box>
    </Box>
  )
}
