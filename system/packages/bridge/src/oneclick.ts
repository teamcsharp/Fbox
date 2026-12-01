/**
 * One-click flash approvals (OP-18). Pure, renderer-side, no React.
 *
 * The policy is unchanged: every call that carries the `flash` permission makes the ToolRegistry ask the operator
 * (DefaultPolicy, `flash` = always ask). What changes is WHO answers that one request when the operator started the
 * flash from the one-click dialog: the dialog's Flash click already is the operator's decision, so instead of a second
 * modal the shell's approval host answers the request the click raised.
 *
 * How the two are tied together, so nothing else can ride on it:
 *   1. On the click, the dialog arms a claim: a fresh random 128-bit nonce plus exactly what the click approves
 *      (tool, package path, expected SHA-256, expected device identity, simulated device id).
 *   2. The dialog sends the nonce in the tool input (`approvalNonce`); the main process forwards the validated input
 *      in its `approval:request` event.
 *   3. The approval host calls {@link claimOneClickApproval}: it answers "approve" only for a `user`-source request
 *      (never `agent`, `extension` or `system`) to that tool, carrying that nonce, with the same package, hash,
 *      device and simulator, within {@link ONE_CLICK_TTL_MS}. The claim is consumed by the match: one click = one
 *      approval = one flash call. No approval is cached; a second call (also a retry) needs a new click.
 * Anything that does not match shows the normal approval modal.
 */

/** The tools a one-click claim can approve. */
export type OneClickTool = 'device.flash' | 'device.simulate.flash';

/** What one Flash click approves. */
export interface OneClickClaim {
  nonce: string;
  tool: OneClickTool;
  packagePath: string;
  expectedSha256: string;
  expectDeviceIdentity: string;
  /** Simulated device id; null for hardware. */
  sim: string | null;
  armedAt: number;
}

/** A claim expires this long after the click (the approval request follows the click within milliseconds). */
export const ONE_CLICK_TTL_MS = 60_000;

const claims = new Map<string, OneClickClaim>();

function randomNonce(): string {
  const bytes = new Uint8Array(16);
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (!c?.getRandomValues) throw new Error('No secure random source: the one-click approval cannot be armed.');
  c.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Arm the approval for ONE flash call the operator just clicked. Returns the nonce to put in the tool input as
 * `approvalNonce`. Call it in the click handler, immediately before invoking the tool.
 */
export function armOneClickApproval(c: Omit<OneClickClaim, 'nonce' | 'armedAt'>, now: number = Date.now()): string {
  for (const [k, v] of claims) if (now - v.armedAt > ONE_CLICK_TTL_MS) claims.delete(k);
  const nonce = randomNonce();
  claims.set(nonce, { ...c, expectedSha256: c.expectedSha256.toLowerCase(), nonce, armedAt: now });
  return nonce;
}

/** Drop a claim that was not used (the call failed before asking, or the dialog closed). */
export function disarmOneClickApproval(nonce: string): void {
  claims.delete(nonce);
}

/** Number of armed, unexpired claims (tests and diagnostics). */
export function armedOneClickApprovals(now: number = Date.now()): number {
  let n = 0;
  for (const v of claims.values()) if (now - v.armedAt <= ONE_CLICK_TTL_MS) n++;
  return n;
}

/** The parts of an `approval:request` the match looks at. */
export interface ApprovalRequestLike {
  tool: string;
  source: string;
  permissions?: readonly string[];
  input?: unknown;
}

/**
 * If `request` is exactly the flash call a Flash click armed, consume that claim and return it (the caller then
 * answers the request with "approved"); otherwise return null. A request carrying an armed nonce but anything else
 * (other tool, package, hash, device or simulator) also consumes the claim, so it can never be used afterwards.
 */
export function claimOneClickApproval(request: ApprovalRequestLike, now: number = Date.now()): OneClickClaim | null {
  const input = (request.input ?? {}) as Record<string, unknown>;
  const nonce = typeof input.approvalNonce === 'string' ? input.approvalNonce : null;
  if (!nonce) return null;
  const c = claims.get(nonce);
  if (!c) return null;
  if (now - c.armedAt > ONE_CLICK_TTL_MS || now < c.armedAt) { claims.delete(nonce); return null; }
  const sim = typeof input.sim === 'string' ? input.sim : null;
  const same = request.source === 'user'
    && request.tool === c.tool
    && input.packagePath === c.packagePath
    && typeof input.expectedSha256 === 'string' && input.expectedSha256.toLowerCase() === c.expectedSha256
    && input.expectDeviceIdentity === c.expectDeviceIdentity
    && sim === c.sim;
  // A request that carries the nonce but comes from another caller or asks for something else burns the claim (fail closed) and gets the modal.
  claims.delete(nonce);
  if (!same) return null;
  return c;
}
