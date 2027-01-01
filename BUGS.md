# Bugs found

## `web/tests/languageCatalogues.test.ts` fails `npm run typecheck`

`tests/languageCatalogues.test.ts:71` reads `RESTORE_VERBS[code].toLowerCase()`; with
`noUncheckedIndexedAccess` an index of `Record<string, string>` is `string | undefined`,
so `tsc --noEmit` reports `TS2532: Object is possibly 'undefined'` and the frontend
typecheck is red for every task, not just the one that introduced it. A non-null
assertion or a lookup fallback restores a clean typecheck.

Resolved: `RESTORE_VERBS` is now keyed on the shipped-language union
(`Record<LanguageCode, string>`), so the lookup is total and no assertion is
needed. `npm run typecheck` is clean.