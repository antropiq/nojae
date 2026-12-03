// Ambient declarations for the globals the build and the editor put on the page.
//
// `vite/client` (already loaded through the Vite configs in tsconfig's `include`)
// covers the `?worker` suffixes `features/editor/monaco-surface.ts` imports. The
// `MonacoEnvironment` global that module sets is declared by `monaco-editor`
// itself, which it does not otherwise import — so the reference below is what
// makes that assignment type-checked instead of implicit `any`. It brings in
// types only: no chunk of Monaco reaches the default screen.
/// <reference types="monaco-editor" />
