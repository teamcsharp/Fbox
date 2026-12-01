/**
 * React renderer for the markdown AST. Every string is rendered as a React text node (escaped by React);
 * `dangerouslySetInnerHTML` is never used. Links are re-validated at render time and images resolve only
 * to inline data URIs, so a document can never make the app (or an exported page) load anything remote.
 */
import { createContext, useContext, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { resolveImageSrc, safeLinkHref, type Block, type Inline } from './markdown';

/** How a style is being shown: interactive inside the app, or static markup for export / print. */
export type RenderMode = 'app' | 'export';

/** Rendering environment shared by every block of one document. */
export interface DocRenderEnv {
  mode: RenderMode;
  /** Relative image path → data URI (project screenshots, bundled images). */
  resolveImage?: (src: string) => string | null;
  /** In-app link handling (https → system browser after confirmation, fm1box: → app action). */
  onLink?: (href: string) => void;
}

/** Context carrying the DocRenderEnv down to nested blocks. */
export const DocEnvContext = createContext<DocRenderEnv>({ mode: 'export' });

/** Read the current DocRenderEnv. */
export const useDocEnv = (): DocRenderEnv => useContext(DocEnvContext);

/** Inline link that never navigates the app window. */
export function DocLink({ href, children, className, title }: { href: string; children: ReactNode; className?: string; title?: string }) {
  const env = useDocEnv();
  const safe = safeLinkHref(href);
  if (!safe) return <>{children}</>;
  const onClick = (e: ReactMouseEvent<HTMLAnchorElement>) => {
    if (env.mode !== 'app') return;
    e.preventDefault();
    if (safe.startsWith('#')) {
      const root = (e.currentTarget.closest('.fmd-root') ?? document) as ParentNode;
      const target = root.querySelector(`[id="${CSS.escape(safe.slice(1))}"]`);
      target?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      return;
    }
    env.onLink?.(safe);
  };
  return <a href={safe} className={className} title={title ?? (safe.startsWith('https:') ? `Open ${safe} in the system browser` : undefined)} onClick={onClick} rel="noreferrer noopener">{children}</a>;
}

/** Image resolved through the environment; unresolvable images show their alt text. */
export function DocImage({ src, alt, className }: { src: string; alt: string; className?: string }) {
  const env = useDocEnv();
  const resolved = resolveImageSrc(src, env.resolveImage);
  if (!resolved) return <span className="fmd-img-missing" title={`Image not available: ${src}`}>{alt || 'image'}</span>;
  return <img src={resolved} alt={alt} className={className} />;
}

/** Render inline nodes. */
export function Inlines({ nodes }: { nodes: readonly Inline[] }) {
  return <>{nodes.map((n, i) => {
    switch (n.t) {
      case 'text': return n.v;
      case 'code': return <code key={i}>{n.v}</code>;
      case 'strong': return <strong key={i}><Inlines nodes={n.c} /></strong>;
      case 'em': return <em key={i}><Inlines nodes={n.c} /></em>;
      case 'br': return <br key={i} />;
      case 'link': return <DocLink key={i} href={n.href}><Inlines nodes={n.c} /></DocLink>;
      case 'image': return <DocImage key={i} src={n.src} alt={n.alt} />;
      default: return null;
    }
  })}</>;
}

/** Render blocks. `number` can prefix heading text (e.g. "2.3") by heading id. */
export function Blocks({ blocks, number, headingOffset = 0 }: { blocks: readonly Block[]; number?: (id: string) => string | undefined; headingOffset?: number }) {
  return <>{blocks.map((b, i) => {
    switch (b.t) {
      case 'heading': {
        const lv = Math.min(6, Math.max(1, b.level + headingOffset));
        const Tag = `h${lv}` as 'h1';
        const n = number?.(b.id);
        return <Tag key={i} id={b.id}>{n ? <span className="fmd-num">{n}</span> : null}<Inlines nodes={b.c} /></Tag>;
      }
      case 'paragraph': {
        const onlyImage = b.c.length === 1 && b.c[0]!.t === 'image';
        if (onlyImage) {
          const img = b.c[0] as Extract<Inline, { t: 'image' }>;
          return <figure key={i} className="fmd-figure"><DocImage src={img.src} alt={img.alt} />{img.alt ? <figcaption>{img.alt}</figcaption> : null}</figure>;
        }
        return <p key={i}><Inlines nodes={b.c} /></p>;
      }
      case 'hr': return <hr key={i} />;
      case 'code': return <pre key={i} className="fmd-code"><code>{b.v}</code></pre>;
      case 'blockquote': return <blockquote key={i}><Blocks blocks={b.blocks} number={number} headingOffset={headingOffset} /></blockquote>;
      case 'list': {
        const items = b.items.map((it, k) => {
          const only = it.blocks.length === 1 && it.blocks[0]!.t === 'paragraph' ? it.blocks[0] : null;
          return (
            <li key={k} className={it.checked === null ? undefined : 'fmd-task'}>
              {it.checked === null ? null : <input type="checkbox" disabled checked={it.checked} readOnly aria-label={it.checked ? 'done' : 'not done'} />}
              {only && only.t === 'paragraph' ? <Inlines nodes={only.c} /> : <Blocks blocks={it.blocks} number={number} headingOffset={headingOffset} />}
            </li>
          );
        });
        return b.ordered ? <ol key={i} start={b.start === 1 ? undefined : b.start}>{items}</ol> : <ul key={i}>{items}</ul>;
      }
      case 'table': return (
        <div key={i} className="fmd-table-wrap">
          <table className="fmd-table">
            <thead><tr>{b.head.map((h, k) => <th key={k} style={b.align[k] ? { textAlign: b.align[k]! } : undefined}><Inlines nodes={h} /></th>)}</tr></thead>
            <tbody>{b.rows.map((r, k) => <tr key={k}>{r.map((c, j) => <td key={j} style={b.align[j] ? { textAlign: b.align[j]! } : undefined}><Inlines nodes={c} /></td>)}</tr>)}</tbody>
          </table>
        </div>
      );
      default: return null;
    }
  })}</>;
}
