/**
 * Types for the two Vite asset imports of this package (see assets.ts). Declared with patterns narrower
 * than vite/client's (`*?worker&url`, `*?url`) so they never collide with it if the shell references it.
 */
declare module '*.worklet.ts?worker&url' {
  const url: string;
  export default url;
}
declare module '*fm1_web.wasm?url' {
  const url: string;
  export default url;
}
