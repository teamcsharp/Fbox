/**
 * @fm1box/bridge/romhelper/ui — the mask-ROM extraction dialog (docs/device-io-design.md §4.10).
 *
 * The three consent statements each have their own checkbox, which starts UNCHECKED on every open; nothing about
 * them is persisted. "Arm" stays disabled until all three are checked, then calls `device.rom.prepare` (all human
 * interaction, including UAC, happens now — before the unit is in download mode). After the operator's go-ahead the
 * dialog calls `device.extract`. Read-only: there is no write action anywhere in this dialog.
 */
import { useEffect, useState } from 'react';
import { Badge, Button, Checkbox, Field, Select, TextInput, callTool, registerDialog, useDialog } from '@fm1box/editor/ui';
import { ROM_CONSENT_TEXT } from './consent';
import { REFERENCE_LOADER } from './protocol';

/** Dialog id for `useDialog.getState().show(ROM_EXTRACT_DIALOG)`. */
export const ROM_EXTRACT_DIALOG = 'bridge.romExtract';

/** Stylesheet of the dialog. */
export const romHelperCss = `
.fm-romx { display: flex; flex-direction: column; gap: 8px; font-size: 12px; padding: 8px; max-width: 720px; }
.fm-romx-card { border: 1px solid var(--fm-border); border-radius: 6px; padding: 8px; display: grid; grid-template-columns: 130px 1fr; gap: 3px 8px; }
.fm-romx-card dt { color: var(--fm-muted); } .fm-romx-card dd { margin: 0; word-break: break-all; }
.fm-romx-consent { border-left: 3px solid var(--fm-warn); padding: 6px 8px; display: flex; flex-direction: column; gap: 6px; }
.fm-romx-danger { border-left: 3px solid var(--fm-danger); padding: 4px 8px; }
.fm-romx-row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.fm-romx-mono { font-family: var(--fm-mono, ui-monospace, monospace); font-size: 11px; word-break: break-all; }
`;

/** The three acknowledgements. */
export interface RomAcks { ramLoader: boolean; chipFamilyIdentity: boolean; powerCycle: boolean }
/** Arm only with all three checked and nothing running. */
export function armEnabled(acks: RomAcks, busy: boolean): boolean {
  return acks.ramLoader && acks.chipFamilyIdentity && acks.powerCycle && !busy;
}

interface RomStatus {
  available: boolean;
  helper: { present: boolean; sha256Ok: boolean; version: string | null; backend: string | null; elevated: boolean | null; problem: string | null };
  loader: { installed: boolean; sha256: string | null; expectedSha256: string };
  consent: { armed: boolean; expiresInMs: number; boundInstance: string | null };
  session: string;
  nextStep: string;
  externalRoute: string;
}
interface Prepared { expiresInMs: number; candidate: { path: string; instance: string } | null; nextStep: string; warnings: string[]; elevated: boolean }
interface Extracted { backupId: string; sha256: string; size: number; readsCompared: number; analysis: { bootHeadValid: boolean; appValid: boolean; firmwareSha256: string | null } }

const errText = (err: unknown): string => { const e = err as { message?: string; hint?: string }; return `${e.message ?? String(err)}${e.hint ? ` — ${e.hint}` : ''}`; };

/** The extraction dialog. Every open starts with all three boxes unchecked. */
export function RomExtractDialog(props: { onClose(): void }) {
  const [acks, setAcks] = useState<RomAcks>({ ramLoader: false, chipFamilyIdentity: false, powerCycle: false });
  const [status, setStatus] = useState<RomStatus | null>(null);
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [left, setLeft] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Extracted | null>(null);
  const [loaderPath, setLoaderPath] = useState('');
  const [elevation, setElevation] = useState<'required' | 'try-unelevated'>('required');
  const [label, setLabel] = useState('');

  const refresh = async () => { try { setStatus(await callTool<RomStatus>('device.rom.status', {})); } catch (err) { setError(errText(err)); } };
  useEffect(() => { void refresh(); }, []);
  useEffect(() => {
    if (!prepared) return;
    const until = Date.now() + prepared.expiresInMs;
    setLeft(Math.ceil(prepared.expiresInMs / 1000));
    const t = setInterval(() => { const s = Math.max(0, Math.ceil((until - Date.now()) / 1000)); setLeft(s); if (!s) clearInterval(t); }, 500);
    return () => clearInterval(t);
  }, [prepared]);

  const act = async (what: string, fn: () => Promise<void>) => {
    setBusy(what); setError(null);
    try { await fn(); } catch (err) { setError(errText(err)); } finally { setBusy(null); void refresh(); }
  };
  const arm = () => act('Preparing (a UAC prompt may appear now)…', async () => {
    const r = await callTool<Prepared>('device.rom.prepare', { acknowledgeRamLoader: true, acknowledgeChipFamilyIdentity: true, acknowledgePowerCycle: true, elevation, armSeconds: 120 });
    setPrepared(r);
  });
  const extract = () => act('Reading the flash twice (do not touch the unit)…', async () => {
    const r = await callTool<Extracted>('device.extract', { method: 'rom', label });
    setResult(r); setPrepared(null);
  });
  const cancel = () => act('Cancelling…', async () => { await callTool('device.rom.cancel', {}); setPrepared(null); });
  const installLoader = () => act('Installing the loader…', async () => { await callTool('device.rom.loader.install', { path: loaderPath.trim() }); });
  const box = (k: keyof RomAcks, text: string) => (
    <Checkbox checked={acks[k]} onChange={(v) => setAcks({ ...acks, [k]: v })} label={text} title={text} data-testid={`romx-ack-${k}`} disabled={!!prepared || !!busy} />
  );

  return (
    <div className="fm-romx" data-testid="rom-extract-dialog">
      <div className="fm-romx-danger"><strong>Read-only mask-ROM extraction.</strong> {ROM_CONSENT_TEXT.summary} Not validated on hardware by FM1box.</div>
      <dl className="fm-romx-card" data-testid="romx-status">
        <dt>ROM helper</dt><dd>{status ? (status.helper.present ? `${status.helper.sha256Ok ? 'hash verified' : 'HASH NOT VERIFIED'}${status.helper.version ? `, v${status.helper.version}` : ''}${status.helper.backend ? `, ${status.helper.backend}` : ''}` : 'not packaged in this build') : '…'}</dd>
        <dt>RAM loader</dt><dd className="fm-romx-mono">{status ? (status.loader.installed ? `installed, SHA-256 ${status.loader.sha256}` : `not installed (expected SHA-256 ${REFERENCE_LOADER.sha256})`) : '…'}</dd>
        <dt>Consent</dt><dd>{status?.consent.armed ? <Badge tone="warn" title="One-time consent armed">armed</Badge> : <Badge tone="muted" title="No consent armed">not armed</Badge>}</dd>
        <dt>Candidate</dt><dd className="fm-romx-mono">{prepared?.candidate ? prepared.candidate.path : status?.consent.boundInstance ?? 'none yet'}</dd>
        <dt>Next step</dt><dd>{status?.nextStep ?? '…'}</dd>
      </dl>
      {status && !status.available ? <div className="fm-romx-danger" data-testid="romx-unavailable">Not available here. {status.externalRoute}</div> : null}
      {status && !status.loader.installed ? (
        <div className="fm-romx-row">
          <Field label="wl82loader.bin" title="Your own copy of JieLi's RAM loader; FM1box never ships or downloads it"><TextInput value={loaderPath} onChange={setLoaderPath} placeholder="C:\\…\\wl82loader.bin" title="Absolute path of wl82loader.bin" /></Field>
          <Button onClick={() => void installLoader()} disabled={!!busy || !loaderPath.trim()} title="Check the file's size and SHA-256 and copy it into the app cache">Install loader</Button>
        </div>
      ) : null}
      <div className="fm-romx-consent" data-testid="romx-consent">
        {box('ramLoader', ROM_CONSENT_TEXT.ramLoader)}
        {box('chipFamilyIdentity', ROM_CONSENT_TEXT.chipFamilyIdentity)}
        {box('powerCycle', ROM_CONSENT_TEXT.powerCycle)}
      </div>
      <div className="fm-romx-row">
        <Field label="Elevation" title="Windows: the helper needs administrator rights to open the download-mode disk; the UAC prompt appears now, before download mode">
          <Select value={elevation} onChange={(v) => setElevation(v as 'required' | 'try-unelevated')} title="Elevation mode" options={[{ value: 'required', label: 'Required (UAC prompt now)' }, { value: 'try-unelevated', label: 'Try without elevation (diagnosis)' }]} />
        </Field>
        <Button variant="primary" onClick={() => void arm()} disabled={!armEnabled(acks, !!busy) || !!prepared || !status?.available} data-testid="romx-arm" title="Verify helper and loader, start the helper and arm a single-use consent">Arm one extraction</Button>
      </div>
      {prepared ? (
        <div className="fm-romx-danger" data-testid="romx-armed">
          <strong>Armed — {left} s left.</strong> {prepared.nextStep}
          <ul>{prepared.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
          <div className="fm-romx-row">
            <Field label="Label" title="Your label for this unit's dump"><TextInput value={label} onChange={setLabel} title="Backup label" /></Field>
            <Button variant="danger" onClick={() => void extract()} disabled={!!busy || left <= 0} data-testid="romx-extract" title="The unit is in download mode now: run the loader and read the whole flash twice">Read the flash now</Button>
            <Button onClick={() => void cancel()} disabled={!!busy} title="Revoke the consent and stop the helper">Cancel</Button>
          </div>
        </div>
      ) : null}
      {busy ? <div>{busy}</div> : null}
      {error ? <div className="fm-romx-danger" data-testid="romx-error">{error}</div> : null}
      {result ? (
        <div className="fm-romx-consent" data-testid="romx-result">
          Stored as backup <strong>{result.backupId}</strong> ({result.size} bytes, {result.readsCompared} identical reads). SHA-256 <span className="fm-romx-mono">{result.sha256}</span>.
          {' '}Boot head {result.analysis.bootHeadValid ? 'valid' : 'NOT valid'}, app {result.analysis.appValid ? 'valid' : 'NOT valid'}. Power-cycle the unit now. Use device.examine to match it against known releases.
        </div>
      ) : null}
      <div className="fm-romx-row"><Button onClick={props.onClose} title="Close this dialog (an armed consent stays until it expires or is cancelled)">Close</Button></div>
    </div>
  );
}

/** Register the dialog (id `bridge.romExtract`). */
export function registerRomHelperUi(): void {
  registerDialog(ROM_EXTRACT_DIALOG, { title: 'Read firmware (mask-ROM, read-only)', width: 760, height: 640, component: () => <RomExtractDialog onClose={() => useDialog.getState().close()} /> });
}
