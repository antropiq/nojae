// One image, full size.
//
// A `Dialog` with `maxWidth: false` and no padding, so the paper is the image
// and nothing else: one image at a time, closed by its own control and by
// Escape (which MUI's modal handles). Which image is open is view state and
// lives in the pane that drew the thumbnail, never in a store.
//
// The name goes on the paper, because that is the element carrying
// `role="dialog"` — the label has to sit where the role does.

import { Box, Dialog, IconButton } from '@mui/material'
import CloseOutlinedIcon from '@mui/icons-material/CloseOutlined'

import { useTranslation } from '../../../shared/i18n'
import type { ChatImage } from '../../../shared/domain/chat-message'

export interface ImageLightboxProps {
  image: ChatImage | null
  onClose: () => void
}

export function ImageLightbox({ image, onClose }: ImageLightboxProps) {
  const { t } = useTranslation()
  return (
    <Dialog
      open={image !== null}
      onClose={onClose}
      maxWidth={false}
      slotProps={{
        paper: {
          'data-testid': 'image-lightbox',
          // The image's name is the only thing that says what is on screen.
          'aria-label': image
            ? t('workbench.conversation.lightboxNamed', { name: image.name })
            : t('workbench.conversation.lightboxUnnamed'),
          sx: { p: 0, position: 'relative', bgcolor: 'background.paper' },
        },
      }}
    >
      {image ? (
        <Box
          component="img"
          src={image.dataUrl}
          alt={image.name}
          sx={{ display: 'block', maxWidth: '90vw', maxHeight: '90vh' }}
        />
      ) : null}
      <IconButton
        aria-label={t('workbench.conversation.closePreview')}
        title={t('workbench.conversation.closePreview')}
        onClick={onClose}
        sx={{ position: 'absolute', top: 0.5, right: 0.5, color: 'text.primary' }}
      >
        <CloseOutlinedIcon />
      </IconButton>
    </Dialog>
  )
}
