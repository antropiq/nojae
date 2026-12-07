// The prompt-helper bullets above the composer.
//
// A bullet is a row of nojae's settings store, so the row count is the store's and
// nothing here invents slots. The drawing rules — the number, the colour, the
// tooltip cap — are `bullet-rules.ts`'s; this component only renders them.
//
// A filled bullet appends its text to the draft and puts the caret back in the
// textarea; a Ctrl/Cmd+click, or an empty bullet, asks for the registration dialog.
// The dialog is addressed by the store's **id**, never by an index: with no count
// rule, the position a bullet is drawn at is not a handle a write can use.
//
// The bullets are inert while a lot runs, and the reason is said in the tooltip
// rather than left to be discovered.

import { Box, IconButton } from '@mui/material'
import { useTheme } from '@mui/material/styles'

import { useTranslation } from '../../../shared/i18n'

import {
  bulletNumber,
  bulletTextColor,
  bulletTooltip,
  clientGray,
  isFilled,
  type Bullet,
} from './bullet-rules'

export type { Bullet } from './bullet-rules'

export interface MemoryBulletsProps {
  bullets: readonly Bullet[]
  /** A lot owns the composer: the bullets are inert, and say so. */
  disabled: boolean
  /** A filled bullet's text, appended to the draft. */
  onAppend: (content: string) => void
  /** The dialog, addressed by the store's id (`null` id = add a bullet). */
  onConfigure: (id: number | null) => void
}

export function MemoryBullets({ bullets, disabled, onAppend, onConfigure }: MemoryBulletsProps) {
  const { t } = useTranslation()
  const theme = useTheme()
  const inertTitle = disabled ? t('workbench.status.lotHint') : undefined

  return (
    <Box
      component="span"
      role="group"
      aria-label={t('workbench.composer.memoryBullets')}
      data-testid="composer-memory-bullets"
      sx={{
        display: 'flex',
        gap: 0.5,
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {bullets.map((bullet, index) => {
        const filled = isFilled(bullet)
        // An empty bullet is drawn the client's gray whatever colour its row
        // carries, and the number's contrast is asked about the colour that is
        // **drawn** — not about a colour nobody sees.
        const background = filled ? bullet.color : clientGray(theme.palette)
        return (
          <IconButton
            key={bullet.id}
            size="small"
            disabled={disabled}
            sx={{
              width: 24,
              height: 24,
              borderRadius: '50%',
              bgcolor: background,
              color: bulletTextColor(background),
              fontSize: 'body2.fontSize',
              '&:hover': { bgcolor: background },
            }}
            title={inertTitle ?? bulletTooltip(bullet)}
            aria-label={
              filled
                ? t('workbench.composer.bulletFilledAria', { number: bulletNumber(index) })
                : t('workbench.composer.bulletEmptyAria', { number: bulletNumber(index) })
            }
            onClick={(event) => {
              if (disabled) return
              if (filled && !event.ctrlKey && !event.metaKey) {
                onAppend(bullet.content)
                return
              }
              onConfigure(bullet.id)
            }}
          >
            {bulletNumber(index)}
          </IconButton>
        )
      })}
      {/* Needed only with no bullets at all: otherwise the dialog, where Add lives,
          would be unreachable because a bullet click is the only way in. */}
      {bullets.length === 0 ? (
        <IconButton
          size="small"
          disabled={disabled}
          aria-label={t('workbench.composer.addBullet')}
          title={inertTitle ?? t('workbench.composer.addBullet')}
          onClick={() => onConfigure(null)}
        >
          +
        </IconButton>
      ) : null}
    </Box>
  )
}
