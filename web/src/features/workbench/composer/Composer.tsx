// The composer: the draft, the images, the verbs, and the one quiet line a wait
// leaves behind.
//
// What the current `WorkBenchInput.vue` does is split three ways: this component
// renders, `use-composer-keys.ts` answers which Enter means what, and
// `use-attachments.ts` answers what may be attached. The draft, the images and the
// strip live in `store/composer.ts`; which dialog is open stays local here —
// including which bullet the registration dialog is editing.
//
// Three rules the component must not re-derive:
//
//   * the **agent gate** — an agent with no model, or a list that never loaded,
//     stops the send and says why, in the same sentence the warning icon carries;
//   * the **wait** — a `reconnecting` frame puts one quiet caption in this strip,
//     drawn from the frame alone, with no timer, no new message and no marker. The
//     composer stays shut through it and Stop ends it;
//   * the **image budget** — the schema and the count are asked where an image is
//     picked, and the refusal lands on the one error line.
//
// The memory bullets are the install's rows, handed in by the view that reads them;
// this strip owns the dialog they open and the append they make.
//
// Staging (`Ctrl`/`Cmd`+Enter or the Stage button) moves the draft to the strip:
// the key handler and the button call the **same** verb, and both prevent the
// textarea's newline, so the chord and the affordance cannot drift apart. The
// strip itself is drawn in the conversation flow, not here — see
// `conversation/StagedPreview.tsx`.
//
// The draft is mirrored as rendered markdown there too, through the same renderer
// a sent turn uses, so what is previewed is exactly what is sent (`conversation/
// DraftPreview.tsx`). The mirror is debounced: a keystroke must not re-cut markdown
// on every character. Neither surface costs the composer any height, which is what
// lets the field fill the whole pane and scroll its own content.

import { useCallback, useEffect, useRef, useState } from 'react'
import { Box, IconButton, Stack, TextField, Typography } from '@mui/material'
import CheckOutlinedIcon from '@mui/icons-material/CheckOutlined'
import CloseOutlinedIcon from '@mui/icons-material/CloseOutlined'
import ContentCopyOutlinedIcon from '@mui/icons-material/ContentCopyOutlined'
import ImageOutlinedIcon from '@mui/icons-material/ImageOutlined'
import PauseOutlinedIcon from '@mui/icons-material/PauseOutlined'
import RestartAltOutlinedIcon from '@mui/icons-material/RestartAltOutlined'
import SendOutlinedIcon from '@mui/icons-material/SendOutlined'
import StopOutlinedIcon from '@mui/icons-material/StopOutlined'
import LayersOutlinedIcon from '@mui/icons-material/LayersOutlined'

import { useTranslation } from '../../../shared/i18n'
import { IMAGE_ACCEPT, humanFileSize } from '../../../shared/api/schema/chat'
import type { AgentRow, AgentsPayload } from '../../../shared/api/schema/agents'
import type { ConfigPayload } from '../../../shared/api/schema/config'
import type { PromptHelperCaps } from '../../../shared/api/schema/promptHelpers'
import type { ChatImage } from '../../../shared/domain/chat-message'
import { conversationMarkdown } from '../../../shared/domain/chat-message'
import { copyText } from '../../../shared/domain/clipboard'
import { phaseInFlight, type BatchActivityState } from '../../../shared/domain/inference-state'
import { findingsLine, selectedAgentGateReason } from '../../../shared/domain/agent-rules'
import { ImageLightbox } from '../conversation/ImageLightbox'
import { BatchModeButton } from '../batch/BatchModeButton'
import { BatchProgressBar } from '../batch/BatchProgressBar'
import { endpointWaitLine, useChatStore } from '../../../store/chat'
import { useBatchStore } from '../../../store/batch'
import { useComposerStore } from '../../../store/composer'
import { useAgentsStore } from '../../../store/agents'
import { AgentSelect } from './AgentSelect'
import { EnhanceButton } from './EnhanceButton'
import { usePromptEnhance } from './use-prompt-enhance'
import { EnterToggle } from './EnterToggle'
import { MemoryBullets, type Bullet } from './MemoryBullets'
import { NEW_BULLET, RegistrationMemoryDlg, type BulletTarget } from './RegistrationMemoryDlg'
import { useComposerStaging } from './use-composer-staging'
import { SaveLoadConversation } from './SaveLoadConversation'
import { useSessionLoader } from './use-session-loader'
import { supportsVision, useAttachments } from './use-attachments'
import { enterGesture, isMacintosh, recallGesture, useComposerKeys } from './use-composer-keys'
import { useComposerRecall } from './use-composer-recall'
import { canSendNow, useComposerSend } from './use-composer-send'

/** How long a keystroke waits before the markdown preview is re-cut. */
export const DRAFT_PREVIEW_DELAY_MS = 200
/** How long the copy confirmation stays before the button goes quiet. */
export const COPY_FEEDBACK_MS = 1500

export interface ComposerProps {
  /** `GET /api/agents`'s answer — undefined while it has not landed, or failed. */
  agents: AgentsPayload | undefined
  /** `GET /api/config`'s answer, for the per-model vision flag and the title. */
  config: ConfigPayload | undefined
  batch: BatchActivityState
  /** The install's prompt-helper rows, in the store's insertion order. */
  bullets?: readonly Bullet[]
  /** The same read's `caps` — the only source of the form's bounds. */
  caps?: PromptHelperCaps | null
  /** The pencil's card is the Agents dialog's own task; this is its seam. */
  onEditAgents?: () => void
  /**
   * The magic stick, already built by the view that owns its gates. It is a node
   * rather than three arguments because the one thing it must not own is the
   * composer's own composition: `AgentSelect` draws it beside the pencil.
   */
  magicStick?: React.ReactNode
}

export function Composer({
  agents,
  config,
  batch,
  bullets = [],
  caps = null,
  onEditAgents,
}: ComposerProps) {
  const { t } = useTranslation()
  const phase = useChatStore((state) => state.phase)
  const error = useChatStore((state) => state.error)
  const endpointWait = useChatStore((state) => state.endpointWait)
  const pausePending = useChatStore((state) => state.pausePending)
  const messageCount = useChatStore((state) => state.messages.length)

  const draft = useComposerStore((state) => state.draft)
  const pendingImages = useComposerStore((state) => state.pendingImages)
  // A dismissal asks the field to take the keyboard. The ask is a counter, so a
  // second dismissal is still answered even though the field already has focus.
  const focusRequest = useComposerStore((state) => state.focusRequest)

  // Which bullet the registration dialog edits: the store's id, `NEW_BULLET` for a
  // row the store does not hold yet, or null for closed. Never an index — with no
  // count rule, the position a bullet is drawn at is not a handle a write can use.
  const [bulletForm, setBulletForm] = useState<BulletTarget>(null)

  const draftRef = useRef<HTMLTextAreaElement>(null)
  const { enterSends, toggleEnterSends } = useComposerKeys()
  // Which pending image is open full-size is view state: it never leaves here.
  const [preview, setPreview] = useState<ChatImage | null>(null)
  // A loaded session's substitution line, which outlives this component only as
  // long as the conversation it explains does.
  const notice = useAgentsStore((state) => state.notice)
  // The agent this tab answers as is session state, read from the slice that owns
  // it: a prop would be a second copy of the selection, and the one that can go
  // stale the moment the dropdown moves.
  const current = useAgentsStore((state) => state.current)
  const selectAgent = useAgentsStore((state) => state.select)

  const streaming = phaseInFlight(phase)
  // A batch owns every surface but Stop and Restart: `batch.active` is true for
  // the whole lot, including the momentary idle between two task turns, which is
  // why the composer cannot key on `streaming` alone here.
  const locked = streaming || batch.active

  const rows: readonly AgentRow[] = agents?.agents ?? []
  const agent = rows.find((row) => row.id === current) ?? null
  // The selected agent's own "can it run" answer, and the composer's one gate. The
  // warning icon, the Send button's disabled state and its title all read these two
  // answers instead of re-deriving the rule.
  const gateReason = selectedAgentGateReason({ data: agents }, agent)
  const canAttach = supportsVision(config?.models, agent)

  // The workspace's sent messages, and the chord that walks them.
  const { recall, refresh } = useComposerRecall()
  const { send, hasContent } = useComposerSend({
    busy: locked,
    gateReason,
    agentMode: agent?.id ?? null,
    onSent: refresh,
  })
  // "Is there anything to send?" counts the strip as well as the composer: the
  // sending key flushes whatever is waiting, and a strip the user has emptied the
  // composer on top of is exactly what they mean to send.
  const canSend = canSendNow({ busy: locked, gateReason, hasContent })
  const { fileInputRef, pickImage, onFilePicked } = useAttachments({ locked })
  const { stage, canStage, stageTitle } = useComposerStaging({ busy: locked })
  // The magic stick: the same two gates Send answers to — a busy composer and the
  // agent's own verdict — plus the draft it rewrites. Shift on the click is read by
  // the button and travels as the ask's own `translate`.
  const {
    enhance,
    busy: enhancing,
    refusal: enhanceRefusal,
  } = usePromptEnhance({
    busy: locked,
    gateReason,
    agentMode: agent?.id ?? null,
  })
  // The magic stick's own column, drawn beside the pencil inside `AgentSelect`.
  const magicStick = <EnhanceButton refusal={enhanceRefusal} busy={enhancing} onEnhance={enhance} />
  const loadSession = useSessionLoader({ agents, rows })

  // The draft mirrored as markdown: what is previewed is exactly what is sent.
  useEffect(() => {
    const timer = setTimeout(() => {
      useComposerStore.getState().setPreviewRaw(draft.trim())
    }, DRAFT_PREVIEW_DELAY_MS)
    return () => clearTimeout(timer)
  }, [draft])

  /** The field takes the keyboard on the next frame: a controlled field, so the
   * caret can only be put back once what it should hold has reached the DOM. */
  const focusDraft = useCallback(() => {
    requestAnimationFrame(() => {
      const el = draftRef.current
      if (el && document.activeElement !== el) el.focus()
    })
  }, [])

  const appendBullet = useCallback(
    (content: string) => {
      useComposerStore.getState().appendDraft(content)
      focusDraft()
    },
    [focusDraft],
  )

  // A dismissed question's ask: the field is already typable during a reply, so
  // this is a focus move and not a state change. Only a request made **while this
  // field exists** is answered: mounting must not steal the keyboard for an ask
  // another composer already took.
  const answered = useRef(focusRequest)
  useEffect(() => {
    if (focusRequest === answered.current) return
    answered.current = focusRequest
    focusDraft()
  }, [focusDraft, focusRequest])

  // Which Enter sends, which writes a newline, and which stages, and which arrow
  // walks the workspace's sent messages. The recall chord is read **before** the
  // Enter gestures, on the same principle staging is: a gesture whose meaning
  // flipped with a keyboard habit would be unusable.
  const onKeydown = useCallback(
    (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      // React's synthetic keyboard event does not carry `isComposing`, so the IME
      // flag is read off the native event it wraps.
      const composing = event.nativeEvent.isComposing
      const direction = recallGesture(
        {
          key: event.key,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          isComposing: composing,
        },
        isMacintosh(),
      )
      if (direction) {
        // The field's own meaning for these keys — the caret to the start or the
        // end — is spent here, and a boundary is prevented too: a silent no-op
        // that still moved the caret would not be one.
        event.preventDefault()
        // The composer is shut while a reply streams or a lot owns the
        // conversation: the field stays visible and inert, and recalls nothing.
        if (locked) return
        if (recall(direction)) {
          // The recalled text reaches the DOM after this render, so the caret is
          // put at its end once it has.
          requestAnimationFrame(() => {
            const el = draftRef.current
            if (el) el.setSelectionRange(el.value.length, el.value.length)
          })
        }
        return
      }
      const gesture = enterGesture(
        {
          key: event.key,
          shiftKey: event.shiftKey,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          isComposing: composing,
        },
        enterSends,
      )
      if (gesture.stages) {
        // The textarea would otherwise insert a newline into the draft a stage just
        // emptied. The verb answers for itself when the composer is shut or there is
        // nothing written to move, so the chord needs no gate of its own.
        event.preventDefault()
        stage()
        return
      }
      if (!gesture.sends) return
      // The newline is what the textarea would have done on its own, so only the
      // sending branch has to prevent anything. The send's own gates — busy, the
      // agent, and whether there is anything to send — are read from the store at
      // the moment of the keypress, not from this closure.
      event.preventDefault()
      void send()
    },
    [enterSends, locked, recall, send, stage],
  )

  // Restart stays live during a batch and means Stop + wipe: the only way back to a
  // launchable state after a stopped batch.
  const canRestart = messageCount > 0 || streaming || batch.active

  const waitLine = endpointWaitLine(endpointWait)

  return (
    <Box
      data-testid="composer"
      sx={{
        p: 1,
        borderTop: '1px solid',
        borderColor: 'divider',
        // The pane it sits in has a dragged height, so the composer is a column:
        // everything above the field takes its own, and the field takes the rest.
        height: '100%',
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
      }}
    >
      {/* The batch meter, above the composer row: it owns the column's full width,
          and it only renders while a lot runs (or just after it ended). */}
      <BatchProgressBar />
      <input
        ref={fileInputRef}
        data-testid="composer-image-input"
        type="file"
        accept={IMAGE_ACCEPT}
        tabIndex={-1}
        aria-hidden="true"
        style={{ display: 'none' }}
        onChange={onFilePicked}
      />

      {/* The wait's status line: one quiet caption in the composer strip, so it
          stays on screen while the conversation scrolls away above it. Drawn from
          the frame alone — no timer and no client-side guess fills it in or takes
          it down — and the endpoint's sentence is quoted verbatim as plain text,
          never markdown, never HTML. A wait is not a failure, so this is a status
          and not an alert. It renders **nothing at all** when no wait is in
          progress, and it adds no control: Stop is already here, because the
          composer is locked through the wait. */}
      {endpointWait ? (
        <Typography
          data-testid="composer-endpoint-wait"
          component="p"
          variant="body2"
          role="status"
          title={waitLine}
          sx={{ color: 'info.main', fontFamily: 'mono.fontFamily' }}
        >
          {waitLine}
        </Typography>
      ) : null}

      {/* The one error line: where a refused attach, a refused send or the server's
          own sentence is announced. It sits above the field, where the strip is, and
          is visible whenever the WorkBench is. */}
      {error ? (
        <Typography
          data-testid="composer-error"
          component="p"
          variant="body2"
          role="alert"
          sx={{ color: 'error.main' }}
        >
          {error}
        </Typography>
      ) : null}

      {/* One row above the textarea: the session controls flanking the memory
          bullets, which stay centered between the two groups. */}
      <Stack
        direction="row"
        spacing={1}
        data-testid="composer-actions-row"
        sx={{ alignItems: 'center', flexWrap: 'wrap' }}
      >
        <Stack
          direction="row"
          spacing={0.5}
          data-testid="composer-actions-left"
          sx={{ alignItems: 'center' }}
        >
          {/* Attaching appends: a message may carry several images, so with one
              already pending the button offers another rather than a replacement.
              Its accessible name stays distinct from every other control's in this
              column. */}
          <IconButton
            data-testid="composer-attach"
            size="small"
            disabled={!canAttach || locked}
            aria-label={
              canAttach
                ? pendingImages.length > 0
                  ? t('workbench.composer.attachAnother')
                  : t('workbench.composer.attach')
                : t('workbench.composer.attachUnsupported')
            }
            title={
              !canAttach
                ? t('workbench.composer.attachUnsupportedTitle')
                : pendingImages.length > 0
                  ? t('workbench.composer.attachAnother')
                  : t('workbench.composer.attach')
            }
            onClick={pickImage}
          >
            <ImageOutlinedIcon fontSize="small" />
          </IconButton>
          {/* Batch mode, right of the session buttons: it belongs to this tab
              only, so it sits in the composer row instead of the app bar. Live
              only while the composer is fully idle — a lot always starts on an
              empty thread. */}
          <BatchModeButton
            disabled={locked}
            reason={
              batch.active
                ? t('workbench.composer.batchRunning')
                : t('workbench.composer.batchReason')
            }
          />
          <ConversationCopyButton hasThread={messageCount > 0} batchActive={batch.active} />
          <SaveLoadConversation
            locked={locked}
            hasThread={messageCount > 0}
            agentMode={agent?.id ?? null}
            onLoadSession={loadSession}
          />
          <AgentSelect
            agents={rows}
            current={current}
            models={config?.models ?? []}
            batchActive={batch.active}
            streaming={streaming}
            notice={notice}
            findings={findingsLine(agents?.findings)}
            onSelect={(id) => selectAgent(id, rows)}
            onEditAgents={onEditAgents ?? (() => undefined)}
            magicStick={magicStick}
          />
        </Stack>

        <Box sx={{ flex: 1, display: 'flex', justifyContent: 'center' }}>
          <MemoryBullets
            bullets={bullets}
            disabled={batch.active}
            onAppend={appendBullet}
            onConfigure={(id) => setBulletForm(id ?? NEW_BULLET)}
          />
        </Box>

        <Stack
          direction="row"
          spacing={0.5}
          data-testid="composer-actions-right"
          sx={{ alignItems: 'center' }}
        >
          <IconButton
            data-testid="composer-restart"
            size="small"
            disabled={!canRestart}
            aria-label={t('workbench.composer.restart')}
            title={t('workbench.composer.restart')}
            onClick={() => {
              // Restart means Stop + wipe for the lot too, and the lot is cleared
              // **first**: the loop must never be left running on a conversation
              // that no longer exists.
              useBatchStore.getState().clearLotRun()
              useChatStore.getState().stop()
              // Restart is the one verb that empties the draft, the images and the
              // strip as well as the thread: the store owns that sweep, so a batch's
              // between-task wipe cannot miss it.
              useChatStore.getState().reset()
            }}
          >
            <RestartAltOutlinedIcon fontSize="small" />
          </IconButton>
          {/* Pause: the non-destructive twin of Stop, and it only exists while a
              reply streams — the `pause_ack` returns the app to idle, so it leaves
              the row exactly when Send comes back. Blinking means the request is
              armed and the button is not clickable. Hidden during a batch: pausing
              one turn while the loop carries on to the next task would contradict
              "Stop is the only control". */}
          {streaming && !batch.active ? (
            <IconButton
              data-testid="composer-pause"
              size="small"
              disabled={pausePending}
              aria-label={
                pausePending ? t('workbench.composer.pausing') : t('workbench.composer.pauseLabel')
              }
              title={pausePending ? t('workbench.composer.pausing') : t('workbench.composer.pause')}
              onClick={() => void useChatStore.getState().pause()}
              sx={pausePending ? { opacity: 0.45 } : undefined}
            >
              <PauseOutlinedIcon fontSize="small" />
            </IconButton>
          ) : null}
          <EnterToggle enterSends={enterSends} onToggle={toggleEnterSends} />
          {/* Stage: the visible half of `Ctrl`/`Cmd`+Enter, because a keyboard-only
              affordance for a state the user has never seen is undiscoverable. It
              renders in every state — the row's verbs keep their order whatever the
              conversation is doing — and it is inert, with the reason in its title,
              exactly when the verb would refuse. Its names avoid "Send message":
              staging does not send, and neither a reader nor a query may be told
              that it does. */}
          <IconButton
            data-testid="composer-stage"
            size="small"
            disabled={!canStage}
            aria-label={t('workbench.composer.stageLabel')}
            title={stageTitle}
            onClick={stage}
          >
            <LayersOutlinedIcon fontSize="small" />
          </IconButton>
          {/* Send and Stop swap on `streaming`, except during a batch: the lot keeps
              Stop live across the moment its own loop spends between two task turns,
              and Send is inert for the whole lot anyway. */}
          {!streaming && !batch.active ? (
            <IconButton
              data-testid="composer-send"
              size="small"
              disabled={!canSend}
              aria-label={t('workbench.composer.send')}
              title={gateReason ?? t('workbench.composer.sendTitle')}
              onClick={() => void send()}
            >
              <SendOutlinedIcon fontSize="small" />
            </IconButton>
          ) : (
            <IconButton
              data-testid="composer-stop"
              size="small"
              aria-label={t('workbench.composer.stopLabel')}
              title={
                batch.active ? t('workbench.composer.stopBatch') : t('workbench.composer.stop')
              }
              // A lot's Stop is the lot's own verb: it clears the loop's flag first
              // (so the inter-task guard sees it) and aborts the turn in flight.
              onClick={() =>
                batch.active ? useBatchStore.getState().stopLot() : useChatStore.getState().stop()
              }
            >
              <StopOutlinedIcon fontSize="small" />
            </IconButton>
          )}
        </Stack>
      </Stack>

      {/* One chip per attached image, in attachment order: each carries its own
          thumbnail and its own remove button, so a set of mockups is individually
          editable before it is sent. */}
      {pendingImages.length > 0 ? (
        <Stack
          direction="row"
          spacing={1}
          data-testid="composer-pending-images"
          sx={{ mt: 1, flexWrap: 'wrap' }}
        >
          {pendingImages.map((image, index) => (
            <PendingImageChip
              key={`${image.name}-${index}`}
              image={image}
              index={index}
              onPreview={setPreview}
            />
          ))}
        </Stack>
      ) : null}

      {/* The strip and the markdown mirror of the draft are no longer drawn here:
          both are the turn that is about to be sent, so they read at the end of the
          conversation flow (`conversation/StagedPreview.tsx`, `conversation/
          DraftPreview.tsx`). */}

      {/* The draft field is the rest of the pane: the two surfaces that used to sit
          under it — the staged rows and the markdown mirror — are drawn in the
          conversation flow, so a long message costs nothing but the field's own
          scrollbar. Its height is the pane's, given to it by CSS alone. */}
      <TextField
        // The field's own element carries the testid, so a spec reads the textarea's
        // value rather than the wrapper's.
        inputRef={draftRef}
        // A `multiline` field is normally rendered through MUI's autosize component,
        // which measures the content and writes an **inline** `height` on the textarea.
        // An inline style outranks every stylesheet rule, so no CSS could have grown the
        // field past its content — and the overflow the preview used to cause came from
        // that growth. `inputComponent` opts out of the autosize while keeping MUI's own
        // styled element, so the textarea stays a MUI input (`width: 100%`,
        // `display: block`, `min-width: 0`) and is sized by CSS alone. It is set on
        // the input slot, which is where `OutlinedInput` takes it.
        multiline
        rows={3}
        fullWidth
        disabled={batch.active}
        value={draft}
        placeholder={
          batch.active
            ? t('workbench.composer.placeholderBatch')
            : enterSends
              ? t('workbench.composer.placeholderEnterSends')
              : t('workbench.composer.placeholderShiftSends')
        }
        onChange={(event) => useComposerStore.getState().setDraft(event.target.value)}
        slotProps={{
          input: { inputComponent: 'textarea' },
          root: {
            // MUI stacks two boxes between the pane and the textarea, so the leftover
            // height has to be handed down through both. The wrapper is a *row* flex
            // whose default `align-items: center` would keep the textarea at its `rows`
            // height; the stretch is what makes it take the height it is given. The last
            // rule is the field itself: MUI sizes a multiline input to its content, and
            // the pane's height replaces that.
            sx: {
              flex: 1,
              minHeight: 0,
              '& .MuiOutlinedInput-root': { flex: 1, minHeight: 0, alignItems: 'stretch' },
              '& .MuiInputBase-input': { height: '100%' },
            },
          },
          htmlInput: {
            'data-testid': 'composer-draft',
            'aria-label': batch.active
              ? t('workbench.composer.inputBatch')
              : streaming
                ? t('workbench.composer.inputStreaming')
                : t('workbench.composer.input'),
            onKeyDown: onKeydown,
          },
        }}
      />

      <ImageLightbox image={preview} onClose={() => setPreview(null)} />

      {/* The bullet's own card, mounted where it is used. Its open state is this
          strip's view state, and it is addressed by the row's id. */}
      <RegistrationMemoryDlg
        target={bulletForm}
        rows={bullets}
        caps={caps}
        onClose={() => setBulletForm(null)}
        onAdd={() => setBulletForm(NEW_BULLET)}
        onSaved={appendBullet}
      />
    </Box>
  )
}

// One attached image, before it is sent: its own thumbnail, its own lightbox
// target and its own remove button, so a set of mockups is individually editable
// before it goes.
function PendingImageChip({
  image,
  index,
  onPreview,
}: {
  image: ChatImage
  index: number
  onPreview: (image: ChatImage) => void
}) {
  const { t } = useTranslation()
  return (
    <Box
      data-testid={`composer-pending-image-${index + 1}`}
      aria-label={t('workbench.composer.attachedImage', { name: image.name })}
      sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}
    >
      <IconButton
        size="small"
        aria-label={t('workbench.conversation.viewImage', { name: image.name })}
        title={t('workbench.conversation.viewImage', { name: image.name })}
        onClick={() => onPreview(image)}
        sx={{ p: 0.25 }}
      >
        <Box
          component="img"
          src={image.dataUrl}
          alt={image.name}
          loading="lazy"
          sx={{ width: 56, height: 56, objectFit: 'cover', borderRadius: 1 }}
        />
      </IconButton>
      <Typography variant="body2">{image.name}</Typography>
      <Typography variant="body2" sx={{ color: 'text.secondary' }}>
        {humanFileSize(image.size)}
      </Typography>
      <IconButton
        size="small"
        aria-label={t('workbench.composer.removeImageAria', { name: image.name })}
        title={t('workbench.composer.removeImage', { name: image.name })}
        onClick={() => useComposerStore.getState().removeImage(index)}
      >
        <CloseOutlinedIcon fontSize="small" />
      </IconButton>
    </Box>
  )
}

// The composer's copy verb: the **whole** conversation as markdown. Each reply has
// its own chip in the transcript; this one answers about the thread.
function ConversationCopyButton({
  hasThread,
  batchActive,
}: {
  hasThread: boolean
  batchActive: boolean
}) {
  const { t } = useTranslation()
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )

  async function copy() {
    if (!hasThread || batchActive) return
    const ok = await copyText(conversationMarkdown(useChatStore.getState().messages))
    setState(ok ? 'copied' : 'failed')
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setState('idle'), COPY_FEEDBACK_MS)
  }

  return (
    <IconButton
      data-testid="composer-copy"
      size="small"
      disabled={!hasThread || batchActive}
      aria-label={
        state === 'copied' ? t('workbench.composer.copiedAria') : t('workbench.composer.copyAria')
      }
      title={
        state === 'copied'
          ? t('workbench.composer.copied')
          : state === 'failed'
            ? t('workbench.composer.copyFailed')
            : t('workbench.composer.copyTitle')
      }
      onClick={() => void copy()}
    >
      {state === 'copied' ? (
        <CheckOutlinedIcon fontSize="small" />
      ) : (
        <ContentCopyOutlinedIcon fontSize="small" />
      )}
    </IconButton>
  )
}
