/**
 * Runs the add-on's pure-Python unit tests (addon/tests/test_pure.py) with the system Python — no Blender,
 * no bpy. Skips with an explicit reason when no Python 3.8+ interpreter is available.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ADDON_DIR } from './test-helpers';

function findPython(): { cmd: string; args: string[]; version: string } | { reason: string } {
  const tried: string[] = [];
  for (const [cmd, ...args] of [['python'], ['python3'], ['py', '-3']] as string[][]) {
    try {
      const out = execFileSync(cmd!, [...args, '-I', '-c', 'import sys; print("%d.%d.%d" % sys.version_info[:3])'], { encoding: 'utf8', timeout: 15_000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      const [major, minor] = out.split('.').map(Number);
      if (major === 3 && (minor ?? 0) >= 8) return { cmd: cmd!, args, version: out };
      tried.push(`${cmd} (${out})`);
    } catch {
      tried.push(`${cmd} (not found)`);
    }
  }
  return { reason: `no Python 3.8+ interpreter on PATH (tried ${tried.join(', ')})` };
}

const python = findPython();
const skip = 'reason' in python ? ` [SKIPPED: ${python.reason}]` : '';

describe('add-on pure Python helpers', () => {
  it.skipIf('reason' in python)(`pass their unittest suite without Blender${skip}`, () => {
    if ('reason' in python) return;
    // -I: isolated (ignores PYTHON* env and the user site), -B: no __pycache__ in the repository.
    const r = spawnSync(python.cmd, [...python.args, '-I', '-B', '-m', 'unittest', 'discover', '-s', join(ADDON_DIR, 'tests'), '-t', ADDON_DIR, '-p', 'test_*.py'], { encoding: 'utf8', timeout: 120_000, windowsHide: true });
    const output = `${r.stdout}\n${r.stderr}`;
    const ran = Number(/Ran (\d+) tests?/.exec(output)?.[1] ?? 0);
    expect(output, output.slice(-3000)).toMatch(/\nOK\b/);
    expect(r.status).toBe(0);
    expect(ran).toBeGreaterThanOrEqual(35);
    expect(output).not.toMatch(/skipped|FAILED|Error/);
  }, 150_000);
});
