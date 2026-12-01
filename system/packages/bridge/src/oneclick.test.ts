import { describe, expect, it } from 'vitest';
import { ONE_CLICK_TTL_MS, armOneClickApproval, armedOneClickApprovals, claimOneClickApproval, disarmOneClickApproval } from './oneclick';

const claim = { tool: 'device.flash' as const, packagePath: 'C:\\lib\\blobs\\aa', expectedSha256: 'AA'.repeat(32), expectDeviceIdentity: 'FM-1_727', sim: null };
const request = (nonce: string, over: Record<string, unknown> = {}, source = 'user', tool = 'device.flash') => ({
  tool, source, permissions: ['flash', 'device.write'],
  input: { packagePath: claim.packagePath, expectedSha256: 'aa'.repeat(32), expectDeviceIdentity: 'FM-1_727', approvalNonce: nonce, ...over },
});

describe('one-click flash approvals', () => {
  it('one click answers exactly one matching user request, once', () => {
    const t = 1_000_000;
    const nonce = armOneClickApproval(claim, t);
    expect(nonce).toMatch(/^[0-9a-f]{32}$/);
    expect(armOneClickApproval(claim, t)).not.toBe(nonce); // every click gets its own nonce
    expect(claimOneClickApproval(request(nonce), t + 50)).toMatchObject({ tool: 'device.flash', expectDeviceIdentity: 'FM-1_727' });
    expect(claimOneClickApproval(request(nonce), t + 60)).toBeNull(); // consumed: a second call needs a new click
  });

  it('never answers the agent, an extension or the system, and burns the claim', () => {
    for (const source of ['agent', 'extension', 'system']) {
      const nonce = armOneClickApproval(claim);
      expect(claimOneClickApproval(request(nonce, {}, source))).toBeNull();
      expect(claimOneClickApproval(request(nonce))).toBeNull(); // the leaked nonce is no longer usable
    }
  });

  it('refuses another tool, package, hash, device or simulator', () => {
    const cases: Array<[Record<string, unknown>, string?]> = [
      [{}, 'device.restore'], [{ packagePath: 'C:\\other.fwsc' }], [{ expectedSha256: 'bb'.repeat(32) }], [{ expectDeviceIdentity: 'FM-1_016' }], [{ sim: 'sim1_x' }],
    ];
    for (const [over, tool] of cases) {
      const nonce = armOneClickApproval(claim);
      expect(claimOneClickApproval(request(nonce, over, 'user', tool ?? 'device.flash'))).toBeNull();
    }
  });

  it('ignores requests without a nonce or with an unknown one, and expires', () => {
    const t = 5_000_000;
    expect(claimOneClickApproval({ tool: 'device.flash', source: 'user', input: { packagePath: 'x' } })).toBeNull();
    expect(claimOneClickApproval(request('00'.repeat(16)))).toBeNull();
    const nonce = armOneClickApproval(claim, t);
    expect(claimOneClickApproval(request(nonce), t + ONE_CLICK_TTL_MS + 1)).toBeNull();
    const n2 = armOneClickApproval(claim, t);
    disarmOneClickApproval(n2);
    expect(claimOneClickApproval(request(n2), t + 1)).toBeNull();
    expect(armedOneClickApprovals(t + 2 * ONE_CLICK_TTL_MS)).toBe(0);
  });

  it('matches a simulated rehearsal only for that simulated device', () => {
    const nonce = armOneClickApproval({ ...claim, tool: 'device.simulate.flash', sim: 'sim1_abc' });
    expect(claimOneClickApproval(request(nonce, { sim: 'sim1_abc' }, 'user', 'device.simulate.flash'))).toMatchObject({ sim: 'sim1_abc' });
  });
});
