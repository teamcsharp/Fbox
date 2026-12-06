/**
 * Types for Vite's worker/worklet URL imports and the emulator WASM asset (see assets.ts).
 */
declare module '*?worker&url' {
  const url: string;
  export default url;
}
declare module '*fm1_web.wasm?url' {
  const url: string;
  export default url;
}
