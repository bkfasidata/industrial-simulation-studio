/// <reference types="vite/client" />
declare module 'occt-import-js' { const f: (o?: Record<string, unknown>) => Promise<unknown>; export default f; }
declare module 'occt-import-js/dist/occt-import-js.wasm?url' { const u: string; export default u; }
declare const __BUILD_INFO__: { version: string; commit: string; commitShort: string; dirty: boolean; builtAt: string };
