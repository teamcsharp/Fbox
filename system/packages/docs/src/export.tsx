/**
 * Self-contained HTML export of a document in any style: one file, inline CSS, images as data URIs,
 * no scripts and no external references (a restrictive CSP meta tag makes that explicit). The same HTML
 * is what the PDF exporter prints, so HTML and PDF always match.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { escapeHtml } from './markdown';
import { type DocModel } from './model';
import { BASE_CSS, defaultStyleFor, getDocStyle, listDocStyles } from './styles';

/** Options for {@link renderDocHtml}. */
export interface ExportOptions {
  /** Relative image path → data URI. */
  resolveImage?: (src: string) => string | null;
  /** Text for the generator meta tag (e.g. "FM1box 0.1.0"). */
  generator?: string;
}

/** Render only the style's markup (no page wrapper). Throws when the style id is unknown. */
export function renderDocMarkup(doc: DocModel, styleId: string, opts: ExportOptions = {}): string {
  const style = getDocStyle(styleId);
  if (!style) throw new Error(`Unknown documentation style "${styleId}" (available: ${listDocStyles().map((s) => s.id).join(', ')})`);
  const C = style.Component;
  return renderToStaticMarkup(<C doc={doc} mode="export" resolveImage={opts.resolveImage} />);
}

/** A complete, self-contained HTML page for the document in the given style (default: the kind's default). */
export function renderDocHtml(doc: DocModel, styleId: string = defaultStyleFor(doc.kind), opts: ExportOptions = {}): string {
  const style = getDocStyle(styleId);
  if (!style) throw new Error(`Unknown documentation style "${styleId}"`);
  const body = renderDocMarkup(doc, styleId, opts);
  const csp = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${csp}">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<meta name="generator" content="${escapeHtml(opts.generator ?? 'FM1box docs')}">`,
    `<meta name="fm1box-doc-style" content="${escapeHtml(style.id)}">`,
    `<title>${escapeHtml(doc.title)}</title>`,
    `<style>html,body{margin:0;padding:0;}body{min-height:100vh;}${BASE_CSS}${style.exportCss}</style>`,
    '</head>',
    `<body class="fmd-export">${body}</body>`,
    '</html>',
  ].join('\n');
}
