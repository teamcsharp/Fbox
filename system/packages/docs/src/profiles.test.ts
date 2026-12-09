import { describe, expect, it } from 'vitest';
import { DOC_PROFILE_BASES, assimilateDocProfile } from './profiles';
import { getDocStyle } from './styles';

describe('assimilateDocProfile layout choice', () => {
  it('maps learn/chapter pages to the skiff-learn layout', () => {
    const p = assimilateDocProfile('import-skiff', 'Skiff', 'https://example.org/skiff/learn/#sounds', '# Sounds\n## Chapter 1\nStep 1 press a key');
    expect(p.base).toBe('skiff-learn');
  });
  it('keeps the existing choices for other documents', () => {
    expect(assimilateDocProfile('import-a', 'A', 'https://example.org/manual', '# A\n## B\n## C\n## D').base).toBe('pdf-manual');
    expect(assimilateDocProfile('import-b', 'B', 'https://example.org/keys', 'Keyboard shortcuts').base).toBe('hotkeys');
  });
  it('every selectable base is a registered style', () => {
    for (const id of DOC_PROFILE_BASES) expect(getDocStyle(id), id).toBeTruthy();
  });
});
