// The language section: the app's language, picked from the shipped registry.
//
// The options are **derived from the registry** — "Auto (browser)" plus every
// language `SHIPPED_LANGUAGES` carries, each shown in its own name and never
// translated — so adding a language is one catalogue file plus one registry line,
// and this section picks it up with no change here.
//
// The selection is the language slice's: choosing an option persists the
// install-scoped preference through the backend and switches the whole app over
// immediately, without a reload. The active choice is the stored preference.

import { Box, Radio, RadioGroup, FormControlLabel, Typography } from '@mui/material'
import { SHIPPED_LANGUAGES, useTranslation, type StoredLanguagePreference } from '../../../shared/i18n'
import { useLanguageStore } from '../../../store/language'

export function LanguageSection() {
  const { t } = useTranslation()
  const preference = useLanguageStore((state) => state.preference)
  const selectLanguage = useLanguageStore((state) => state.selectLanguage)
  const choice: StoredLanguagePreference = preference ?? 'auto'

  return (
    // The section fills the dialog frame's body row; the options are its own
    // scroll area, so the frame keeps the height the other sections gave it.
    <Box
      data-testid="settings-language"
      sx={{ display: 'flex', flexDirection: 'column', gap: 1, flex: 1, minHeight: 0 }}
    >
      <Typography variant="body2" color="text.secondary">
        {t('settings.language.note')}
      </Typography>
      <Box data-testid="settings-language-options" sx={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto' }}>
        <RadioGroup
          aria-label={t('settings.language.groupAria')}
          value={choice}
          onChange={(event) => void selectLanguage(event.target.value)}
        >
          <FormControlLabel
            data-testid="language-option-auto"
            value="auto"
            control={<Radio size="small" />}
            label={t('settings.language.auto')}
          />
          {SHIPPED_LANGUAGES.map((language) => (
            <FormControlLabel
              key={language.code}
              data-testid={`language-option-${language.code}`}
              value={language.code}
              control={<Radio size="small" />}
              label={language.name}
            />
          ))}
        </RadioGroup>
      </Box>
    </Box>
  )
}