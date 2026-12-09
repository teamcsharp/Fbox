/** Portable, data-only documentation styles inferred from imported documentation. */
import {z} from 'zod';
/** Built-in style ids an imported profile can use as its layout; order is the order shown in the style editor. */
export const DOC_PROFILE_BASES = ['readable','pdf-manual','feature-index','hotkeys','firmware-card','ledger','skiff-learn'] as const;
export const DocProfile = z.object({
  id:z.string().regex(/^import-[a-z0-9-]{1,30}$/), name:z.string().min(1).max(100),
  base:z.enum(DOC_PROFILE_BASES),
  accent:z.string().regex(/^#[0-9a-fA-F]{6}$/), background:z.string().regex(/^#[0-9a-fA-F]{6}$/), foreground:z.string().regex(/^#[0-9a-fA-F]{6}$/),
  font:z.enum(['sans','serif','mono']), fontSize:z.number().int().min(12).max(22),
  sections:z.array(z.string().max(100)).max(40), sourceUrl:z.string().max(2000),
  evidence:z.array(z.string().max(250)).max(10),
  sourceFirmware:z.string().max(200).optional(),sourceDocument:z.string().max(200).optional(),selection:z.string().max(2000).optional(),
});
export type DocProfile = z.infer<typeof DocProfile>;
/** Infer a reusable presentation profile from document headings and constrained CSS tokens.
 * The layout is chosen from the text: keycap/hotkey wording → `hotkeys`; collapsible or feature-index
 * wording → `feature-index`; "learn" pages or numbered chapters/lessons/steps → `skiff-learn`; four or more
 * headings → `pdf-manual`; otherwise `readable`.
 * @param id Profile id (`import-…`, validated by {@link DocProfile}).
 * @param name Source name; " documentation" is appended.
 * @param sourceUrl Where the text came from, kept for attribution.
 * @param text Markdown or HTML (including inline CSS) of the source document.
 * @returns Editable values and evidence, not a pixel-perfect clone; never copies scripts, assets or executable CSS.
 * @throws ZodError when the id is malformed.
 */
export function assimilateDocProfile(id:string,name:string,sourceUrl:string,text:string):DocProfile {
  const sections=[...text.matchAll(/^#{1,3}\s+(.+)$|<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/gmi)].map(m=>(m[1]??m[2]??'').replace(/<[^>]*>/g,'').replace(/[*`]/g,'').trim().slice(0,100)).filter(Boolean).slice(0,40);
  const colour=(property:string,fallback:string)=>{
    const value=new RegExp(`(?:^|[;{\\s])${property}\\s*:\\s*(#[a-f0-9]{6}|#[a-f0-9]{3})(?![a-f0-9])`,'i').exec(text)?.[1];
    return value?.length===4?'#'+[...value.slice(1)].map(c=>c+c).join(''):value??fallback;
  };
  const styled=/[\w-]+\s*:\s*#[a-f\d]{3,6}/i.test(text);
  const base=/keycap|hotkeys|keyboard shortcuts/i.test(text)?'hotkeys':/<details|searchable|feature.index/i.test(text)?'feature-index':/\/learn\b|\b(?:chapter|lesson|step)\s+\d/i.test(sourceUrl+' '+text)?'skiff-learn':sections.length>=4?'pdf-manual':'readable';
  return DocProfile.parse({id,name:`${name} documentation`,base,accent:colour('(?:--accent|--primary|border-color)','#6d9cff'),background:colour('background(?:-color)?','#161b22'),foreground:colour('color','#e6edf3'),font:/font-family\s*:[^;}]*monospace/i.test(text)?'mono':/font-family\s*:[^;}]*\bserif\b/i.test(text)&&!/font-family\s*:[^;}]*sans-serif/i.test(text)?'serif':'sans',fontSize:16,sections,sourceUrl,evidence:[`${sections.length} headings extracted; ${base} layout inferred from document structure.`,styled?'CSS colour/font tokens extracted where present; remaining values use fBox defaults.':'No CSS palette found; colours and typography use editable fBox defaults.','No upstream logos, images, scripts or web fonts copied into this style.']});
}
