// Attaching images to the next message.
//
// Three rules, and all three are answered **as the image is picked**:
//
//   * the file must be one the backend accepts — the mime list, the base64
//     payload and the decoded byte cap are the schema in
//     `shared/api/schema/chat.ts`, which the send path reads too (invariant 10);
//   * the turn's image budget spans the strip **and** the composer, and the
//     seventh image is refused here rather than at flush time, so the refusal
//     reaches the user where they are attaching;
//   * attaching is only offered when the model the next turn will run on is
//     declared vision-capable. `/api/config` carries the flag **per model**, so
//     it is read off the selected agent's model, not off "the" connection.
//
// A refusal lands on the conversation's one error line, because that is where the
// user is looking when the file picker answers.

import { useCallback, useRef, type ChangeEvent, type RefObject } from 'react'

import { attachRefusal, dataUrlRefusal } from '../../../shared/api/schema/chat'
import type { ConfigModel } from '../../../shared/api/schema/config'
import type { AgentRow } from '../../../shared/api/schema/agents'
import { useChatStore } from '../../../store/chat'
import { imageBudgetRefusal, useComposerStore } from '../../../store/composer'

/**
 * The model the next send will run on: the selected agent's, because that is the
 * agent the turn runs as. An agent with no model falls back to the catalogue's
 * first entry — the same answer the old composer gave, and the reason the vision
 * flag is still a real flag rather than a guess.
 */
export function modelInView(
  models: readonly ConfigModel[] | undefined,
  agent: AgentRow | null,
): ConfigModel | null {
  const list = models ?? []
  if (list.length === 0) return null
  if (agent && agent.modelId !== null) {
    return list.find((model) => model.id === agent.modelId) ?? null
  }
  return list[0] ?? null
}

/** Is that model declared able to take image input? */
export function supportsVision(
  models: readonly ConfigModel[] | undefined,
  agent: AgentRow | null,
): boolean {
  return modelInView(models, agent)?.supportsVision === true
}

export interface Attachments {
  fileInputRef: RefObject<HTMLInputElement | null>
  pickImage: () => void
  onFilePicked: (event: ChangeEvent<HTMLInputElement>) => void
  attach: (file: File | undefined | null) => void
}

export function useAttachments({ locked }: { locked: boolean }): Attachments {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const pendingImages = useComposerStore((state) => state.pendingImages)
  const staged = useComposerStore((state) => state.staged)

  const attach = useCallback(
    (file: File | undefined | null) => {
      if (!file) return
      const refuse = (sentence: string) => useChatStore.setState({ error: sentence })

      const refused = attachRefusal({ type: file.type, size: file.size })
      if (refused) {
        refuse(refused)
        return
      }
      // Counted before the file is read: the strip's images and the composer's
      // own are one budget, and a refusal after the read would arrive after the
      // user already waited for it.
      const overBudget = imageBudgetRefusal(pendingImages, staged)
      if (overBudget) {
        refuse(overBudget)
        return
      }
      const reader = new FileReader()
      reader.onload = () => {
        const dataUrl = String(reader.result)
        // The same schema, asked of what was actually read: a file whose declared
        // type and its bytes disagree is refused here, not by the server later.
        const unusable = dataUrlRefusal(dataUrl)
        if (unusable) {
          refuse(unusable)
          return
        }
        useComposerStore.getState().addImage({
          dataUrl,
          name: file.name || 'image',
          size: file.size,
        })
      }
      reader.onerror = () => refuse('Could not read the selected image.')
      reader.readAsDataURL(file)
    },
    [pendingImages, staged],
  )

  const onFilePicked = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const input = event.target
      attach(input.files?.[0])
      // Reset so picking the same file again still fires the change event.
      input.value = ''
    },
    [attach],
  )

  const pickImage = useCallback(() => {
    if (locked) return
    fileInputRef.current?.click()
  }, [locked])

  return { fileInputRef, pickImage, onFilePicked, attach }
}
