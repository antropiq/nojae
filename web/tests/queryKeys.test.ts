import { describe, expect, it } from 'vitest'

import { installationKeyPrefixes, queryKeys, workspaceKeyPrefixes } from '../src/shared/api/keys'

// The key is the typed replacement for `withWorkspace(url)`: the folder a read
// is about is part of its identity, so the builder writes it and no call site
// ever does.

const ROOT = '/srv/app'

/** Every workspace-scoped builder, called with its folder. */
const workspaceScoped: readonly (readonly unknown[])[] = [
  queryKeys.workspace(ROOT),
  queryKeys.fsTree(ROOT),
  queryKeys.fsFile(ROOT, 'a.ts'),
  queryKeys.fsDiff(ROOT, 'a.ts'),
  queryKeys.fsSearch(ROOT, 'src', 'todo'),
  queryKeys.fsFiles(ROOT),
  queryKeys.fsStat(ROOT, ['a.ts']),
  queryKeys.fsStatus(ROOT),
  queryKeys.fsSessionFiles(ROOT),
  queryKeys.batchLot(ROOT, 7),
  queryKeys.batchDocumentations(ROOT),
  queryKeys.backgroundTrace(ROOT),
  queryKeys.plannerTree(ROOT),
  queryKeys.plannerNode(ROOT, 'task', 13),
  queryKeys.plannerNode(ROOT, 'conversation', 7),
  queryKeys.mcp(ROOT),
  queryKeys.lsp(ROOT),
  queryKeys.lspLog(ROOT, 'pyright'),
  queryKeys.wizardScan(ROOT),
  queryKeys.sentMessages(ROOT),
]

/** Every installation-scoped builder. */
const installationScoped: readonly (readonly unknown[])[] = [
  queryKeys.health(),
  queryKeys.config(),
  queryKeys.servers(),
  queryKeys.models(),
  queryKeys.agents(),
  queryKeys.promptHelpers(),
  queryKeys.terminal(),
  queryKeys.wizardCatalogue(),
  queryKeys.wizardConnection('code'),
]

describe('query keys', () => {
  it('is stable — the same arguments answer with the same key', () => {
    expect(queryKeys.fsTree(ROOT)).toEqual(queryKeys.fsTree(ROOT))
    expect(queryKeys.fsFile(ROOT, 'src/main.ts')).toEqual(queryKeys.fsFile(ROOT, 'src/main.ts'))
    expect(queryKeys.fsSearch(ROOT, 'src', 'todo')).toEqual(queryKeys.fsSearch(ROOT, 'src', 'todo'))
    // A key is an array, so it is comparable by value and usable as a cache identity.
    for (const key of [...workspaceScoped, ...installationScoped]) {
      expect(Array.isArray(key)).toBe(true)
    }
  })

  it('carries the folder in every workspace-scoped key', () => {
    for (const key of workspaceScoped) {
      expect(key).toContain(ROOT)
    }
  })

  it('keeps the folder out of every installation-scoped key', () => {
    for (const key of installationScoped) {
      expect(key).not.toContain(ROOT)
    }
    expect(queryKeys.servers()).toEqual(['config', 'servers'])
    expect(queryKeys.wizardConnection('code')).toEqual(['wizard', 'connection', 'code'])
  })

  it('separates two folders, and two arguments, from each other', () => {
    expect(queryKeys.fsTree('/one')).not.toEqual(queryKeys.fsTree('/two'))
    expect(queryKeys.fsTree('/one', 'src')).not.toEqual(queryKeys.fsTree('/one', 'docs'))
    expect(queryKeys.fsStatus('/one')).not.toEqual(queryKeys.fsFiles('/one'))
    // One key per workspace: a stale option list must not survive a workspace
    // switch and offer another folder's lots.
    expect(queryKeys.batchDocumentations('/one')).not.toEqual(queryKeys.batchDocumentations('/two'))
    expect(queryKeys.batchLot('/one', 7)).not.toEqual(queryKeys.batchLot('/one', 8))
    expect(queryKeys.batchLot('/one', 7)).not.toEqual(queryKeys.batchLot('/two', 7))
    // The tree's marks and the session's list answer each other's staleness if they
    // share a key, so they are told apart here.
    expect(queryKeys.fsSessionFiles('/one')).not.toEqual(queryKeys.fsStatus('/one'))
    // The flags of a search are part of its answer.
    expect(queryKeys.fsSearch('/one', '', 'q', true)).not.toEqual(
      queryKeys.fsSearch('/one', '', 'q', false),
    )
    // One buffer per folder: a tab that moves must not walk another's asks.
    expect(queryKeys.sentMessages('/one')).not.toEqual(queryKeys.sentMessages('/two'))
    // One trace per folder: the spy window watches its own workspace's lot.
    expect(queryKeys.backgroundTrace('/one')).not.toEqual(queryKeys.backgroundTrace('/two'))
    expect(queryKeys.backgroundTrace('/one')).not.toEqual(queryKeys.batchLot('/one', 7))
    expect(queryKeys.backgroundTrace('/one')).not.toEqual(queryKeys.batchDocumentations('/one'))
    // The planner: one folder's plan is not another's, and a documentation and a
    // task of the same number are two different bodies.
    expect(queryKeys.plannerTree('/one')).not.toEqual(queryKeys.plannerTree('/two'))
    expect(queryKeys.plannerNode('/one', 'task', 7)).not.toEqual(
      queryKeys.plannerNode('/two', 'task', 7),
    )
    expect(queryKeys.plannerNode('/one', 'task', 7)).not.toEqual(
      queryKeys.plannerNode('/one', 'documentation', 7),
    )
    // The thread is a body of its own beside the specification it was captured from,
    // so the two rows of one id are two caches, and so is a task of the same number.
    expect(queryKeys.plannerNode('/one', 'conversation', 7)).not.toEqual(
      queryKeys.plannerNode('/two', 'conversation', 7),
    )
    expect(queryKeys.plannerNode('/one', 'conversation', 7)).not.toEqual(
      queryKeys.plannerNode('/one', 'documentation', 7),
    )
    expect(queryKeys.plannerNode('/one', 'conversation', 7)).not.toEqual(
      queryKeys.plannerNode('/one', 'task', 7),
    )
  })

  it('keys a stat read by the set of paths, not by their order', () => {
    expect(queryKeys.fsStat('/one', ['b.ts', 'a.ts'])).toEqual(
      queryKeys.fsStat('/one', ['a.ts', 'b.ts']),
    )
    expect(queryKeys.fsStat('/one', ['a.ts'])).not.toEqual(queryKeys.fsStat('/one', ['b.ts']))
  })

  it('names the two scopes a folder change is decided against', () => {
    // A hub is bound to a folder at birth, so `hubs` is scoped by it; the
    // terminal registry is the app's, so `terminal` is not.
    expect(workspaceKeyPrefixes).toEqual([
      ['fs'],
      ['batch'],
      ['planner'],
      ['hubs'],
      ['sent-messages'],
      ['workspace'],
      ['wizard', 'scan'],
    ])
    expect(installationKeyPrefixes).toEqual([
      ['health'],
      ['config'],
      ['terminal'],
      ['wizard', 'catalogue'],
      ['wizard', 'connection'],
    ])

    // Both planner reads answer under the `planner` prefix, so moving a folder
    // drops exactly those and no other cache entry — the thread among them.
    for (const key of [
      queryKeys.plannerTree(ROOT),
      queryKeys.plannerNode(ROOT, 'task', 13),
      queryKeys.plannerNode(ROOT, 'conversation', 7),
    ]) {
      expect(['planner'].every((part, i) => key[i] === part)).toBe(true)
    }
    for (const key of workspaceScoped) {
      expect(
        workspaceKeyPrefixes.some((prefix) => prefix.every((part, i) => key[i] === part)),
      ).toBe(true)
    }
    for (const key of installationScoped) {
      expect(
        installationKeyPrefixes.some((prefix) => prefix.every((part, i) => key[i] === part)),
      ).toBe(true)
    }
  })
})
