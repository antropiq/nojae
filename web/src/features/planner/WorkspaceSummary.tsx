// The workspace root's own answer in the preview column: where this project stands,
// counted out of the tree the screen already holds.
//
// It is a census and **not a rendered document** — no Markdown is synthesised and
// none is painted — and it reads nothing but the folder-scoped tree already in the
// cache, so choosing the root is answered without a second question to the store.
//
// Every status and every state is listed whether or not it holds anything, and each
// line keeps its own space: the block is the same height however the counts move,
// which is what makes it readable as a census rather than as a list of whatever
// happens to exist.

import { useMemo } from 'react'
import { Box, Stack, Typography } from '@mui/material'
import { useQuery } from '@tanstack/react-query'

import { plannerTreeQuery } from '../../shared/api/planner'
import { useTranslation } from '../../shared/i18n'
import { useWorkspaceStore } from '../../store/workspace'
import {
  SPECIFICATION_STATUSES,
  TASK_STATES,
  markerLabelKey,
  plannerCounts,
} from './planner-tree-rows'

/** A word and its count each keep a slot, so a longer label or a two-digit count
 * never reflows the block. */
const WORD_SLOT = { flex: '0 0 9rem', color: 'text.secondary' }
const COUNT_SLOT = { flex: '0 0 2.5rem' }

/** One group of the census: a heading, then one line per word of the vocabulary. */
function Group({
  label,
  testId,
  words,
  counts,
}: {
  label: string
  testId: string
  words: readonly string[]
  counts: Record<string, number>
}) {
  const { t } = useTranslation()

  return (
    <Box data-testid={testId} sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
      <Typography variant="subtitle2">{label}</Typography>
      {words.map((word) => {
        // The word is spelled the way the tree's markers spell it: a word the
        // vocabulary has never carried is shown as itself, never as a missing key.
        const key = markerLabelKey(word)
        return (
          <Stack key={word} direction="row" spacing={1} data-testid={`${testId}-${word}`}>
            <Box component="span" sx={WORD_SLOT}>
              {key === null ? word : t(key)}
            </Box>
            <Box component="span" sx={COUNT_SLOT} data-testid={`${testId}-count-${word}`}>
              {counts[word] ?? 0}
            </Box>
          </Stack>
        )
      })}
    </Box>
  )
}

/** The workspace root's answer: the specifications of this workspace per status and
 * its tasks per state. */
export function WorkspaceSummary() {
  const { t } = useTranslation()
  const folder = useWorkspaceStore((state) => state.workspace)
  const booted = useWorkspaceStore((state) => state.booted)

  // The same key the tree reads, so the answer is the cached one and a folder
  // nobody has planned in counts as the zeros it is rather than as a failure.
  const tree = useQuery({ ...plannerTreeQuery(folder), enabled: booted })
  const counts = useMemo(() => plannerCounts(tree.data), [tree.data])

  return (
    <Box
      component="section"
      data-testid="planner-summary"
      sx={{ px: 2, pt: 1.5, pb: 2, display: 'flex', flexDirection: 'column', gap: 2 }}
    >
      <Typography variant="h6" data-testid="planner-summary-heading">
        {t('planner.summary.heading')}
      </Typography>
      <Group
        label={t('planner.summary.specifications')}
        testId="planner-summary-specifications"
        words={SPECIFICATION_STATUSES}
        counts={counts.statuses}
      />
      <Group
        label={t('planner.summary.tasks')}
        testId="planner-summary-tasks"
        words={TASK_STATES}
        counts={counts.states}
      />
    </Box>
  )
}
