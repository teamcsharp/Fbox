/**
 * Hardware profiles. Data is generated from evidence-backed discovery (scripts/gen-hardware-profile.mjs);
 * every field is a Fact with a confidence label. Use the helpers below instead of hardcoding dimensions.
 */
import fm1Json from './profiles/fm1.json';
import { HardwareProfile } from './schema';

const profiles = new Map<string, HardwareProfile>();
profiles.set('fm1', HardwareProfile.parse(fm1Json));

/** Schema-validated hardware profile by id (default `'fm1'`, the only bundled one). Throws `Unknown hardware profile` for other ids. */
export function getHardwareProfile(id = 'fm1'): HardwareProfile {
  const p = profiles.get(id);
  if (!p) throw new Error(`Unknown hardware profile "${id}"`);
  return p;
}
/** Ids and display names of the bundled hardware profiles, for pickers. */
export function listHardwareProfiles(): { id: string; name: string }[] {
  return [...profiles.values()].map((p) => ({ id: p.id, name: p.name }));
}

/** Display geometry for editors and renderers; throws if the profile does not establish it. */
export function displayGeometry(profile: HardwareProfile): { width: number; height: number; colorFormat: string } {
  const { width, height, colorFormat } = profile.display;
  if (width.value == null || height.value == null) throw new Error(`Display size of "${profile.name}" is unknown`);
  return { width: width.value, height: height.value, colorFormat: colorFormat.value ?? 'unknown' };
}
