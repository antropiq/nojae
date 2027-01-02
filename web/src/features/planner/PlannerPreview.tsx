// The Planner's right column: the chosen node under a head naming it, and its body
// painted as Markdown. The workspace root is the one exception — it is answered with
// the census instead of a document, and reads no body at all.
//
// The head is a fixed block: every field it can carry keeps a line whether or not
// this node holds one, so choosing another row never resizes the body — which is also
// why its stamps come from the node read and not from the tree, whose payload carries
// identities only.
//
// The body reaches the DOM one way: `renderMarkdown`, then `sanitize`, then the table
// wrap and the Mermaid hydration the Editor's file preview already runs. Nothing here
// renders, sanitises or rewrites an image source on its own.

import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { Box, Stack, Typography } from '@mui/material'
import { useQuery } from '@tanstack/react-query'

import { plannerNodeQuery } from '../../shared/api/planner'
import { useTranslation } from '../../shared/i18n'
import { hydrateMermaid } from '../../shared/render/mermaid'
import { wrapMarkdownTables } from '../../shared/render/markdown-tables'
import { renderMarkdown } from '../../shared/render/markdown'
import { sanitize } from '../../shared/render/sanitize'
import { usePlannerStore } from '../../store/planner'
import { useWorkspaceStore } from '../../store/workspace'
import type { PlannerNodePayload } from '../../shared/api/schema/planner'
import { markerLabelKey } from './planner-tree-rows'
import { WorkspaceSummary } from './WorkspaceSummary'

/** Every head line reserves its own height, so an absent field leaves the space and
 * the head does not shrink around it. */
const HEAD_LINE = { display: 'flex', alignItems: 'baseline', gap: 2, minHeight: '1.5rem' }
const HEAD_TITLE_LINE = { ...HEAD_LINE, minHeight: '2rem' }

/** The task half of a node read, or null: the fields only a task carries are read off
 * it, so they stay empty while the answer is still on its way. */
function taskOf(node: PlannerNodePayload | undefined) {
  return node?.kind === 'task' ? node : null
}

/** A stamp as a person reads it; the store's own text when it cannot be read. */
function stamp(value: string | undefined): string {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

/** One head field: its name, then its value in a slot of its own — an empty value
 * leaves the slot empty instead of dropping the line. */
function Field({ label, testId, value }: { label: string; testId: string; value: string }) {
  return (
    <Typography component="span" variant="caption" color="text.secondary" noWrap>
      {label}
      <Typography component="span" sx={{ ml: 0.5 }} data-testid={testId}>
        {value}
      </Typography>
    </Typography>
  )
}

/** The head: the kind, the title, the standing, and — for a task — its place in the
 * run and the specification that owns it.
 *
 * `isTask` comes from the chosen row and not from the answer, so the two fields a task
 * alone carries are there — empty, then filled — from the moment the row is chosen. */
function Head({ node, isTask }: { node: PlannerNodePayload | undefined; isTask: boolean }) {
  const { t } = useTranslation()

  const task = taskOf(node)

  // The store's word for this node's standing, spelled as the tree spells it: a word
  // the vocabulary has never carried is shown as itself, never as a missing key.
  const standing =
    node === undefined ? '' : node.kind === 'documentation' ? node.status : node.state
  const standingKey = standing === '' ? null : markerLabelKey(standing)
  const marker = standing === '' || standingKey === null ? standing : t(standingKey)

  // The lot's map is a task row, and the head calls it what it is.
  const kindKey =
    node === undefined
      ? ''
      : node.kind === 'documentation'
        ? 'planner.kinds.specification'
        : node.isBigPicture
          ? 'planner.kinds.bigPicture'
          : 'planner.kinds.task'

  return (
    <Box
      data-testid="planner-preview-head"
      sx={{ px: 2, pt: 1.5, pb: 1, display: 'flex', flexDirection: 'column', gap: 0.5 }}
    >
      <Stack direction="row" spacing={1} sx={HEAD_TITLE_LINE}>
        <Typography variant="overline" color="text.secondary" data-testid="planner-preview-kind">
          {kindKey === '' ? '' : t(kindKey)}
        </Typography>
        <Typography variant="h6" noWrap data-testid="planner-preview-title">
          {node?.title ?? ''}
        </Typography>
      </Stack>
      <Stack direction="row" sx={HEAD_LINE}>
        <Typography variant="body2" color="text.secondary" data-testid="planner-preview-marker">
          {marker}
        </Typography>
        {isTask ? (
          <Field
            label={t('planner.preview.position')}
            testId="planner-preview-position"
            value={task ? String(task.position) : ''}
          />
        ) : null}
        {isTask ? (
          <Field
            label={t('planner.kinds.specification')}
            testId="planner-preview-specification"
            value={task?.documentationTitle ?? ''}
          />
        ) : null}
      </Stack>
      <Stack direction="row" sx={HEAD_LINE}>
        <Field
          label={t('planner.preview.created')}
          testId="planner-preview-created"
          value={stamp(node?.createdAt)}
        />
        <Field
          label={t('planner.preview.updated')}
          testId="planner-preview-updated"
          value={stamp(node?.updatedAt)}
        />
      </Stack>
    </Box>
  )
}

/** The runner's dated notes, below the body. The section belongs to every task, and
 * its emptiness is stated rather than left as an unexplained gap. */
function Remarks({ remarks }: { remarks: string | undefined }) {
  const { t } = useTranslation()
  const label = t('planner.preview.remarks')

  return (
    <Box
      component="section"
      aria-label={label}
      data-testid="planner-preview-remarks"
      sx={{ mt: 2, pt: 1, borderTop: '1px solid', borderColor: 'divider' }}
    >
      <Typography variant="subtitle2">{label}</Typography>
      {remarks === undefined ? null : remarks === '' ? (
        <Typography variant="body2" color="text.secondary" data-testid="planner-preview-no-remarks">
          {t('planner.preview.noRemarks')}
        </Typography>
      ) : (
        <Typography
          component="div"
          variant="body2"
          data-testid="planner-preview-remarks-text"
          sx={{ whiteSpace: 'pre-wrap' }}
        >
          {remarks}
        </Typography>
      )}
    </Box>
  )
}

export function PlannerPreview() {
  const { t } = useTranslation()
  const folder = useWorkspaceStore((state) => state.workspace)
  const booted = useWorkspaceStore((state) => state.booted)
  const selected = usePlannerStore((state) => state.selected)
  const rootSelected = usePlannerStore((state) => state.rootSelected)

  // Nothing is asked before the tab knows its folder and has chosen a row; the ids of
  // the disabled query are placeholders, because nothing reads them while it is off.
  const node = useQuery({
    ...plannerNodeQuery(folder, selected?.kind ?? 'documentation', selected?.id ?? 0),
    enabled: booted && selected !== null,
  })

  const body = node.data
  const html = useMemo(() => (body ? renderMarkdown(body.content, { mermaid: true }) : ''), [body])

  const rootRef = useRef<HTMLDivElement>(null)
  const tokenRef = useRef(0)

  // The table wrap lands with the commit that painted the body, so a wide table is
  // contained before the browser ever paints it stretched.
  useLayoutEffect(() => {
    const root = rootRef.current
    if (root && html) wrapMarkdownTables(root)
  }, [html])

  useEffect(() => {
    const root = rootRef.current
    if (!root || !html) return
    tokenRef.current += 1
    const token = tokenRef.current
    void hydrateMermaid(root, { isValid: () => token === tokenRef.current })
  }, [html])

  // The root has no body and no stamps: the region is named by what it is.
  const label = rootSelected ? t('planner.kinds.workspace') : (body?.title ?? '')

  return (
    <Box
      component="section"
      role="region"
      aria-label={label === '' ? t('planner.preview.ariaLabel') : label}
      // Reachable by keyboard: a labelled region nobody can tab to is a region the
      // keyboard cannot read.
      tabIndex={0}
      data-testid="planner-preview"
      sx={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, minWidth: 0 }}
    >
      {rootSelected ? (
        // The root's answer is a census, not a document: no head, no body, and no
        // read of a node the tree does not have.
        <WorkspaceSummary />
      ) : node.error ? (
        // The store's own sentence, verbatim — never an empty node, which would
        // answer a refusal with nothing. The tree paints its refusal the same way.
        <Box role="alert" data-testid="planner-preview-refused" sx={{ p: 1 }}>
          <Typography variant="body2">{node.error.message}</Typography>
        </Box>
      ) : (
        <>
          <Head node={body} isTask={selected?.kind === 'task'} />

          {/* The head keeps its place: the scroll belongs to what sits below it, so
              the page never scrolls and a new selection never moves the head. */}
          <Box
            data-testid="planner-preview-scroll"
            sx={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto', px: 2, pb: 2 }}
          >
            <Box
              ref={rootRef}
              data-testid="planner-preview-body"
              dangerouslySetInnerHTML={{ __html: sanitize(html) }}
            />
            {/* A body still on its way leaves the area reserved and says so, instead
                of the panel collapsing and jumping when the answer lands. */}
            {node.isPending ? (
              <Typography
                variant="body2"
                color="text.secondary"
                data-testid="planner-preview-loading"
              >
                {t('planner.preview.loading')}
              </Typography>
            ) : null}
            {selected?.kind === 'task' ? <Remarks remarks={taskOf(body)?.remarks} /> : null}
          </Box>
        </>
      )}
    </Box>
  )
}
