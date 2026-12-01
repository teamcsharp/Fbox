/**
 * Operator approval prompts. The main process emits `approval:request` when the policy engine needs a
 * decision; requests queue and are answered one at a time through bridge.respondApproval(id, approved).
 *
 * A request that includes the `flash` permission writes firmware to a physical device: it gets a distinct danger
 * treatment and a one-click "Flash device" confirm (OP-18, 2026-12-01: no typed word). That one click is the approval
 * for that one call — nothing is cached, every flash call asks again, and Deny / Esc refuse it.
 *
 * One exception, decided here and nowhere else: a flash the operator started with the Flash button of the one-click
 * flash dialog (@fm1box/bridge `oneclick.ts`) is answered by that click, so it does not raise a second modal. Only a
 * `user`-source request carrying the single-use nonce the dialog armed for exactly that package, hash and device
 * qualifies; agent and extension requests always show this modal (and extensions are denied `flash` by the policy).
 */
import { useEffect, useState } from 'react';
import { ShieldAlert, TriangleAlert, Zap } from 'lucide-react';
import { claimOneClickApproval } from '@fm1box/bridge';
import type { Permission } from '@fm1box/tools';
import { Badge, Button, Modal, getBridge, toast, useBridgeEvent, type BadgeTone } from '@fm1box/editor/ui';
import { appendLog, safeJson } from './logStore';
import { useShell, type PendingApproval } from './state';

/** The main process stops waiting after 10 minutes and treats the request as denied. */
const EXPIRES_MS = 10 * 60_000;

const PERMISSION_INFO: Record<Permission, { label: string; tone: BadgeTone; meaning: string }> = {
  'project.read': { label: 'read project', tone: 'muted', meaning: 'Read the open project and workspace files' },
  'project.write': { label: 'change project', tone: 'accent', meaning: 'Change the project document or files in the workspace' },
  'fs.read': { label: 'read files', tone: 'muted', meaning: 'Read files outside the project, inside approved folders' },
  'fs.write': { label: 'write files', tone: 'warn', meaning: 'Write files inside approved folders' },
  exec: { label: 'run a process', tone: 'warn', meaning: 'Start a managed process (compiler, emulator, Blender, Ghidra)' },
  network: { label: 'network', tone: 'warn', meaning: 'Send or receive data over the network' },
  lan: { label: 'LAN service', tone: 'warn', meaning: 'Use an explicitly enabled LAN service' },
  'device.read': { label: 'read device', tone: 'muted', meaning: 'Enumerate or read from USB / MIDI hardware' },
  'device.write': { label: 'write to device', tone: 'warn', meaning: 'Send data to hardware (not flashing)' },
  flash: { label: 'FLASH FIRMWARE', tone: 'danger', meaning: 'Write firmware to a physical device' },
  destructive: { label: 'destructive', tone: 'danger', meaning: 'Delete or overwrite user data' },
  secrets: { label: 'credentials', tone: 'danger', meaning: 'Read or write stored credentials' },
};
const SOURCE_INFO: Record<string, { label: string; tone: BadgeTone; meaning: string }> = {
  user: { label: 'you', tone: 'muted', meaning: 'You started this action in the app' },
  agent: { label: 'AI agent', tone: 'accent', meaning: 'The assistant wants to run this tool' },
  extension: { label: 'extension', tone: 'warn', meaning: 'An MCP extension wants to run this tool' },
  system: { label: 'system', tone: 'muted', meaning: 'An internal fBox service wants to run this tool' },
};

function ApprovalModal({ approval, queued }: { approval: PendingApproval; queued: number }) {
  const { id, request } = approval;
  const resolve = useShell((s) => s.resolveApproval);
  const isFlash = request.permissions.includes('flash');
  const [busy, setBusy] = useState(false);
  const source = SOURCE_INFO[request.source] ?? { label: request.source, tone: 'warn' as BadgeTone, meaning: 'Unknown caller' };
  const input = safeJson(request.input, 2);

  const respond = async (approved: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      await getBridge().respondApproval(id, approved);
      appendLog({ at: new Date().toISOString(), level: approved ? 'warn' : 'info', scope: 'approval', message: `${approved ? 'Approved' : 'Denied'} ${request.tool} (requested by ${request.source}; ${request.permissions.join(', ') || 'no permissions'})` });
    } catch (err) {
      toast.error('Could not send the approval decision', String((err as Error)?.message ?? err));
    } finally {
      resolve(id);
    }
  };

  return (
    <Modal
      key={id}
      testId="approval-modal"
      danger={isFlash}
      dismissable
      closeOnBackdrop={false}
      onClose={() => void respond(false)}
      width={540}
      title={(
        <span className="fm-row">
          {isFlash ? <Zap size={15} /> : <ShieldAlert size={15} />}
          <span>{isFlash ? 'Flash firmware to a physical device?' : 'Approval required'}</span>
          {queued > 0 ? <Badge tone="muted">{queued} more waiting</Badge> : null}
        </span>
      )}
      footer={(
        <>
          <span className="fm-muted fm-approval-hint">Denying is always safe. Esc denies.</span>
          <span className="fm-spacer" />
          <Button data-testid="approval-deny" data-autofocus="" title="Refuse this tool call; nothing is run (Esc)" disabled={busy} onClick={() => void respond(false)}>Deny</Button>
          <Button
            data-testid="approval-approve"
            variant={isFlash ? 'danger' : 'primary'}
            title={isFlash ? 'Allow this one call to write firmware to the connected device (one attempt; the next flash asks again)' : 'Allow this one tool call to run'}
            disabled={busy}
            onClick={() => void respond(true)}
          >
            {isFlash ? 'Flash device' : 'Approve'}
          </Button>
        </>
      )}
    >
      <div className="fm-approval" data-approval-id={id} data-flash={isFlash ? 'true' : 'false'}>
        {isFlash ? (
          <div className="fm-approval-danger" data-testid="approval-flash-warning">
            <TriangleAlert size={18} />
            <div>
              <strong>This writes firmware to the connected hardware.</strong>
              <div>An interrupted or incompatible flash can leave the device unable to start until it is recovered. Check the device identity and package below; if the summary says FULL RESTORE, your click also confirms that the boot head is rewritten. One click approves this one attempt.</div>
            </div>
          </div>
        ) : null}
        <div className="fm-field"><span className="fm-label">Tool</span><span className="fm-field-control"><code className="fm-code" data-testid="approval-tool">{request.tool}</code></span></div>
        <div className="fm-field"><span className="fm-label">Requested by</span><span className="fm-field-control"><Badge tone={source.tone} title={source.meaning}><span data-testid="approval-source">{source.label}</span></Badge></span></div>
        <div className="fm-field">
          <span className="fm-label">Permissions</span>
          <span className="fm-field-control" data-testid="approval-permissions">
            {request.permissions.length === 0 ? <span className="fm-muted">none declared</span> : request.permissions.map((p) => {
              const info = PERMISSION_INFO[p] ?? { label: p, tone: 'warn' as BadgeTone, meaning: p };
              return <Badge key={p} tone={info.tone} title={info.meaning}>{info.label}</Badge>;
            })}
          </span>
        </div>
        <div className="fm-approval-summary fm-selectable" data-testid="approval-summary">{request.summary}</div>
        <details className="fm-approval-input">
          <summary data-testid="approval-input-toggle">Tool input ({input.length.toLocaleString()} characters)</summary>
          <pre className="fm-code fm-scroll" data-testid="approval-input">{input}</pre>
        </details>
      </div>
    </Modal>
  );
}

/**
 * Queues `approval:request` events and shows them one at a time as a modal (tool, caller, permissions,
 * summary, raw input). Deny / Esc / closing all deny; the backdrop does not close it. A request still open
 * after 10 minutes is dropped with a warning, matching the main process, which has denied it by then.
 * Every decision is written to the Log panel. Mounted once at the app root.
 */
export function ApprovalHost() {
  const approvals = useShell((s) => s.approvals);
  const push = useShell((s) => s.pushApproval);
  const resolve = useShell((s) => s.resolveApproval);
  useBridgeEvent('approval:request', ({ id, request }) => {
    if (typeof id !== 'string' || !request || typeof request.tool !== 'string') return;
    // The operator's Flash click in the one-click dialog already is the decision for exactly this call (see above).
    const claim = Array.isArray(request.permissions) && request.permissions.includes('flash') ? claimOneClickApproval(request) : null;
    if (claim) {
      appendLog({ at: new Date().toISOString(), level: 'warn', scope: 'approval', message: `Approved ${request.tool} by the operator's Flash click in the one-click flash dialog (${claim.sim ? `simulated device ${claim.sim}` : `device "${claim.expectDeviceIdentity}"`}, package ${claim.expectedSha256.slice(0, 12)}…)` });
      void getBridge().respondApproval(id, true).catch((err) => toast.error('Could not send the approval decision', String((err as Error)?.message ?? err)));
      return;
    }
    push({ id, request: { ...request, permissions: Array.isArray(request.permissions) ? request.permissions : [], summary: String(request.summary ?? '') }, receivedAt: Date.now() });
    appendLog({ at: new Date().toISOString(), level: 'warn', scope: 'approval', message: `Approval requested for ${request.tool} by ${request.source}` });
  });
  const current = approvals[0];
  // A request the main process has already given up on must not stay on screen as if it were still live.
  useEffect(() => {
    if (!current) return;
    const left = current.receivedAt + EXPIRES_MS - Date.now();
    const timer = setTimeout(() => {
      resolve(current.id);
      toast.warn(`The approval request for ${current.request.tool} expired and was denied`);
    }, Math.max(0, left));
    return () => clearTimeout(timer);
  }, [current, resolve]);
  if (!current) return null;
  return <ApprovalModal key={current.id} approval={current} queued={approvals.length - 1} />;
}
