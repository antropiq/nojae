// The magic stick beside the pencil.
//
// One button, three looks, and nothing it decides for itself: the composer hands it
// the verdict on whether it may ask (`refusal`), and whether it is asking (`busy`) is
// what swaps the wand for a spinner. The wand is drawn in every state — inert among
// them — because the row's verbs keep their order whatever the composer is doing.
//
// **Shift is the second verb**: the click carrying it asks for the answer in English,
// which is why the title has to say both. Neither the accessible name nor the title
// may contain another control's name in this column, or two controls answer the same
// query.

import { IconButton } from '@mui/material'
import AutoFixHighOutlinedIcon from '@mui/icons-material/AutoFixHighOutlined'
import CircularProgress from '@mui/material/CircularProgress'

import { useTranslation } from '../../../shared/i18n'

export interface EnhanceButtonProps {
  /** Why the button cannot ask, or null when it can. */
  refusal: string | null
  /** An ask is in flight, so the wand is a spinner and the button takes no click. */
  busy: boolean
  onEnhance: (translate: boolean) => void
}

export function EnhanceButton({ refusal, busy, onEnhance }: EnhanceButtonProps) {
  const { t } = useTranslation()
  const title = refusal ?? t('workbench.composer.enhanceTitle')

  return (
    <IconButton
      data-testid="composer-enhance"
      size="small"
      // Disabled while inert, and while an ask is in flight: the second state is
      // already the first, so there is no state of its own to spell here.
      disabled={refusal !== null}
      aria-label={t('workbench.composer.enhance')}
      title={title}
      onClick={(event) => onEnhance(event.shiftKey)}
    >
      {busy ? (
        <CircularProgress size={16} aria-hidden="true" />
      ) : (
        <AutoFixHighOutlinedIcon fontSize="small" />
      )}
    </IconButton>
  )
}
