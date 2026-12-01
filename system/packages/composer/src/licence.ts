/**
 * Licence rules of the composer (docs/licenses.md §3–§4): classify a licence text into a family, combine the
 * licences of a composition, and report conflicts with the alternatives. An engineering reading of the licence
 * texts, not legal advice; unknown terms stay unknown and block copying.
 */
import type { LicenceFamily } from './model.ts';

/** Family of a licence string (SPDX id, SPDX expression or free text such as "all rights reserved (text)"). */
export function licenceFamily(licence: string | null | undefined): LicenceFamily {
  if (!licence || !licence.trim()) return 'none';
  const l = licence.toLowerCase();
  if (/noassertion|no licen[cs]e|unlicensed|none stated/.test(l)) return 'none';
  if (/all rights reserved|proprietary|closed|commercial|redistribution .*only|fm1 devices only/.test(l) && !/gpl|mit|mpl|apache|bsd/.test(l)) return 'proprietary';
  if (/agpl/.test(l)) return 'agpl3';
  if (/gpl-?2\.0-only|gplv2 only|gpl-2\.0(?!-or-later|\+)/.test(l) && !/lgpl/.test(l)) return 'gpl2-only';
  if (/\bgpl|gnu general public/.test(l) && !/lgpl|lesser|library/.test(l)) return 'gpl3';
  if (/mpl|mozilla|lgpl|lesser general|epl|cddl/.test(l)) return 'weak-copyleft';
  if (/ofl|open font/.test(l)) return 'font';
  if (/\bmit\b|bsd|apache|isc|zlib|unlicense|cc0|public.domain|wtfpl|boost|bsl-1/.test(l)) return 'permissive';
  if (/cc[- ]by/.test(l)) return 'permissive';
  return 'unknown';
}

/** True when the family's terms allow copying the code into another firmware at all. */
export function reusableFamily(f: LicenceFamily): boolean {
  return f === 'permissive' || f === 'font' || f === 'weak-copyleft' || f === 'gpl3' || f === 'gpl2-only' || f === 'agpl3';
}

/** Licence of the FM1box platform files every composed firmware links (build-feasibility.md §6 row A). */
export const PLATFORM_LICENCES: ReadonlyArray<{ licence: string; scope: string }> = [
  { licence: 'MPL-2.0', scope: 'felucca-bsp platform files and the FM1box adapter fm1box_hal_fm1.c' },
  { licence: 'MIT', scope: 'FM1box glue and generated code (fm1box_app.h, composer host); marking follows the operator\'s pending FM1box licence decision' },
  { licence: 'Apache-2.0', scope: 'three JieLi AC79 packaging files in the package' },
];

/** Combined outcome of a set of licences. */
export interface LicenceCombination {
  /** Licence the whole firmware is distributed under. */
  result: string;
  families: Record<string, string[]>;
  /** Blocking conflicts (each names the licences and the alternatives). */
  conflicts: string[];
  notes: string[];
}

/**
 * Combine element licences with the platform's. Rules (docs/licenses.md §4):
 *  - any GPL-3.0 element makes the whole firmware GPL-3.0 (MPL-2.0 platform files may be combined under MPL §3.3);
 *  - proprietary / "all rights reserved" / unknown terms cannot be combined: blocking, alternatives named;
 *  - GPL-2.0-only cannot be combined with GPL-3.0 or Apache-2.0 code;
 *  - fonts under OFL-1.1 may be bundled with software of any licence (the font keeps its licence).
 */
export function combineLicences(items: ReadonlyArray<{ element: string; licence: string | null }>, opts: { includePlatform?: boolean } = {}): LicenceCombination {
  const families: Record<string, string[]> = {};
  const all = [...items, ...(opts.includePlatform === false ? [] : PLATFORM_LICENCES.map((p) => ({ element: `platform: ${p.scope}`, licence: p.licence })))];
  for (const it of all) (families[licenceFamily(it.licence)] ??= []).push(`${it.element} (${it.licence ?? 'no licence stated'})`);
  const conflicts: string[] = [];
  const notes: string[] = [];
  const has = (f: LicenceFamily): boolean => (families[f]?.length ?? 0) > 0;
  const alt = 'Alternatives: reimplement it natively in FM1box (composer.reimplement), leave it out, or ask its author for a licence.';
  if (has('proprietary')) conflicts.push(`Proprietary / all-rights-reserved terms cannot be copied into a firmware: ${families.proprietary!.join('; ')}. ${alt}`);
  if (has('none')) conflicts.push(`No licence is stated (treated as all rights reserved: inspect and emulate only): ${families.none!.join('; ')}. ${alt}`);
  if (has('unknown')) conflicts.push(`Licence terms not recognised: ${families.unknown!.join('; ')}. Read the licence text and record it, or ${alt.toLowerCase()}`);
  if (has('gpl2-only') && (has('gpl3') || has('agpl3') || all.some((x) => /apache/i.test(x.licence ?? '')))) conflicts.push(`GPL-2.0-only code cannot be combined with GPL-3.0 or Apache-2.0 code: ${families['gpl2-only']!.join('; ')}. ${alt}`);
  let result: string;
  if (has('agpl3')) result = 'AGPL-3.0 (whole firmware)';
  else if (has('gpl3')) {
    const orLater = (families.gpl3 ?? []).every((s) => /or-later|\+\)/i.test(s));
    result = orLater ? 'GPL-3.0-or-later (whole firmware)' : 'GPL-3.0-only (whole firmware)';
    if (has('weak-copyleft')) notes.push('MPL-2.0 files are combined with GPL-3.0 code under MPL-2.0 §3.3 (secondary licence); they keep their notices.');
    notes.push('Distributing the firmware requires offering its complete corresponding source under the GPL-3.0.');
  } else if (has('gpl2-only')) result = 'GPL-2.0-only (whole firmware)';
  else if (has('weak-copyleft')) result = 'MPL-2.0 file-level for the MPL files; the other files keep their own (permissive) licences';
  else result = 'permissive licences only (each file keeps its notice)';
  if (has('font')) notes.push('Fonts under OFL-1.1 are bundled as fonts: they keep their licence and may not be sold on their own.');
  if (has('permissive')) notes.push('Permissive licences (MIT, BSD, Apache-2.0) require keeping their copyright and licence notices.');
  if (conflicts.length) result = `undetermined: ${conflicts.length} licence conflict(s)`;
  return { result, families, conflicts, notes };
}

/** Normalise "GPL-3.0-only WITH … exception" etc. to the SPDX-ish id used in project.licenses. */
export function spdxOf(licence: string | null): string {
  if (!licence) return 'NOASSERTION';
  const m = /([A-Za-z0-9.+-]+(?:-only|-or-later)?)/.exec(licence.trim());
  const first = m ? m[1]! : licence.trim();
  if (/^ofl/i.test(licence) || /open font/i.test(licence)) return 'OFL-1.1';
  if (/^sil$/i.test(first)) return 'OFL-1.1';
  if (/all rights reserved/i.test(licence)) return 'LicenseRef-all-rights-reserved';
  return first;
}

/**
 * Licence of a file from the tree's licensing documents (LICENSING.md / CREDITS.md lines naming the file), for
 * files without a header (generated fonts, tables). Returns null when no line names the file and a licence.
 */
export function licenceFromDocs(path: string, docs: ReadonlyArray<{ path: string; text: string }>): { licence: string; evidence: string } | null {
  const base = path.slice(path.lastIndexOf('/') + 1);
  const re = /\b(MIT|MPL-2\.0|Apache-2\.0|GPL-3\.0(?:-only|-or-later)?|GPL-2\.0(?:-only)?|LGPL-[0-9.]+|BSD-[0-9]-Clause|CC0(?:-1\.0)?|CC BY(?:-SA)? [0-9.]+|SIL OFL 1\.1|OFL-1\.1|all rights reserved|WTFPL|ISC|Zlib)\b/i;
  for (const d of docs) {
    const lines = d.text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]!;
      if (!l.includes(base)) continue;
      const m = re.exec(l);
      if (m) return { licence: /ofl/i.test(m[1]!) ? 'OFL-1.1' : m[1]!, evidence: `${d.path}:${i + 1}` };
    }
  }
  return null;
}
