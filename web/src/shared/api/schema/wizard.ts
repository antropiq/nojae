// The shapes of the wizard's five routes: the catalogue, the connection, the
// scan, and the two model steps.
//
// The two steps answer **one shape whatever happened** — the route builds the
// same page for a prepared member and for a refused step, with the member and
// the verdict empty — so the schema describes that one shape and the client
// never has to ask "which kind of answer is this". A step's `outcome` is the
// route's word, spelled once here: `ok` carries candidates or the member,
// `empty` is the model answering and finding nothing (a stop, not a failure),
// `failed` names why there is no answer.
//
// A member is the hub declaration's JSON, so it is kept as the plain value it
// is: the client renders it as text and never reads a field out of it. The
// catalogue's `identity`/`requirements`/`relevance` groups are the shape
// `core/mcphub/catalogue.py` builds, and only the two halves the list shows are
// required — an entry the loader accepted has them.
//
// Nothing here carries a credential, a URL or a sampler value: the connection
// read answers three **names** and one verdict, and that is the whole surface.

import { z } from 'zod'

/** The two families, spelled the way the panels and the routes spell them. */
export const wizardFamilies = ['mcp', 'lsp'] as const
export const wizardOutcomes = ['ok', 'empty', 'failed'] as const

/** The install lines, keyed by platform: `any` where no platform differs. */
export const wizardInstall = z.record(z.string(), z.string())

/** One catalogue entry's shown halves. */
export const wizardIdentity = z.object({
  name: z.string(),
  description: z.string(),
  docs: z.string(),
})

export const wizardCatalogueEntry = z.object({
  id: z.string(),
  identity: wizardIdentity,
  /** The declaration member, kept as the JSON it is. */
  member: z.record(z.string(), z.unknown()),
  requirements: z
    .object({
      requires: z.record(z.string(), z.object({ package: z.string(), install: z.string() })),
      inputs: z.array(
        z.object({
          name: z.string(),
          label: z.string().optional(),
          slot: z.string(),
          required: z.boolean().optional(),
        }),
      ),
    })
    .optional(),
})

/** `GET /api/wizard/catalogue` — committed data, and the reader's notes. */
export const wizardCataloguePayload = z.object({
  entries: z.array(wizardCatalogueEntry),
  notes: z.array(z.string()),
})

/** `GET /api/wizard/connection` — who the dialog would run as. */
export const wizardConnectionPayload = z.object({
  agentMode: z.string(),
  agent: z.string().nullable().optional(),
  server: z.string().nullable().optional(),
  model: z.string().nullable().optional(),
  canRun: z.boolean(),
  refusal: z.string().nullable().optional(),
})

/** `GET /api/wizard/scan` — the derived facts about this folder, never its bytes. */
export const wizardScanPayload = z.object({
  facts: z.record(z.string(), z.unknown()).nullable().optional(),
})

/** One server the model proposed for this folder, best first. */
export const wizardProposal = z.object({
  id: z.string(),
  command: z.array(z.string()),
  extensions: z.array(z.string()),
  workspaceRoot: z.string(),
  evidence: z.string(),
})

/** The propose step — the LSP flow's page 1. */
export const wizardProposePayload = z.object({
  outcome: z.enum(wizardOutcomes),
  sentence: z.string().nullable().optional(),
  proposals: z.array(wizardProposal).optional(),
  notes: z.array(z.string()).optional(),
  declarationPath: z.string().nullable().optional(),
})

/** The prepare step — both families' page 2 and page 3. */
export const wizardPreparePayload = z.object({
  family: z.enum(wizardFamilies),
  outcome: z.enum(wizardOutcomes),
  sentence: z.string().nullable().optional(),
  notes: z.array(z.string()).optional(),
  declarationPath: z.string().nullable().optional(),
  declarationExists: z.boolean().optional(),
  id: z.string().nullable().optional(),
  member: z.record(z.string(), z.unknown()).nullable().optional(),
  snippet: z.string().nullable().optional(),
  accepted: z.boolean().nullable().optional(),
  verdict: z.string().nullable().optional(),
  verdictNotes: z.array(z.string()).optional(),
  readiness: z.string().nullable().optional(),
  program: z.string().nullable().optional(),
  searched: z.array(z.string()).nullable().optional(),
  install: wizardInstall.optional(),
  requiresInstall: z.boolean().optional(),
  decisions: z.array(z.string()).optional(),
  duplicate: z.string().nullable().optional(),
  valueForm: z.string().nullable().optional(),
  valueWarning: z.string().nullable().optional(),
  valueFindings: z.array(z.unknown()).optional(),
  offered: z.boolean().optional(),
})

export type WizardFamily = (typeof wizardFamilies)[number]
export type WizardOutcome = (typeof wizardOutcomes)[number]
export type WizardInstallLines = z.infer<typeof wizardInstall>
export type WizardCatalogueEntry = z.infer<typeof wizardCatalogueEntry>
export type WizardCataloguePayload = z.infer<typeof wizardCataloguePayload>
export type WizardConnectionPayload = z.infer<typeof wizardConnectionPayload>
export type WizardScanPayload = z.infer<typeof wizardScanPayload>
export type WizardProposal = z.infer<typeof wizardProposal>
export type WizardProposePayload = z.infer<typeof wizardProposePayload>
export type WizardPreparePayload = z.infer<typeof wizardPreparePayload>
