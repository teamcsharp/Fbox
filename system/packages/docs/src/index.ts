/**
 * @fm1box/docs — documentation and changelog system (pure part: no node:, no DOM, no React).
 *
 * Markdown engine → document model → (styles in ./ui, export in ./node) ; generators for the app
 * reference, the open project's manual / hotkeys / pitch / firmware page / how-tos / changelog; doc
 * coverage extraction; export path validation.
 */
/** Package id. */
export const PACKAGE = '@fm1box/docs';
export * from './markdown';
export * from './model';
export * from './mdutil';
export * from './howto';
export * from './project';
export * from './app-docs';
export * from './paths';
export * from './profiles';
export { tokenize, parseDocComment, extractApi, extractTools, extractControls, apiDocsToMarkdown, type ApiSymbol, type ControlSource, type DocComment, type Token, type ToolSource } from './coverage';
