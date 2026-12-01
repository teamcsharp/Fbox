/**
 * Persistent bottom hardware resource bar (outside the dock, always visible). Renders the component the
 * budget package registered with registerResourceBar(); until then it states plainly that the resource
 * engine is not loaded and shows only the evidence-labelled limits of the target hardware profile —
 * never an estimate of usage.
 */
import { Component, memo, type ReactNode } from 'react';
import { Gauge } from 'lucide-react';
import { getHardwareProfile, type Confidence, type HardwareProfile } from '@fm1box/project-model';
import { ConfidenceBadge, getResourceBar, useProjectSelector } from '@fm1box/editor/ui';

class BarBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) { console.error('Resource bar crashed', error); }
  render() {
    return this.state.error ? <span className="fm-resource-note is-error">Resource bar failed: {this.state.error.message}</span> : this.props.children;
  }
}

function bytes(n: number): string {
  if (n >= 1024 * 1024) return `${Number((n / (1024 * 1024)).toFixed(2))} MiB`;
  if (n >= 1024) return `${Number((n / 1024).toFixed(1))} KiB`;
  return `${n} B`;
}

function Limit<T>({ label, fact, format }: { label: string; fact: { value: T | null; confidence: Confidence; evidence?: string }; format: (v: T) => string }) {
  const known = fact.value !== null && fact.value !== undefined;
  return (
    <span className="fm-resource-limit" title={fact.evidence}>
      <span className="fm-muted">{label}</span>
      <span className={known ? undefined : 'fm-muted'}>{known ? format(fact.value as T) : 'unknown'}</span>
      <ConfidenceBadge level={known ? fact.confidence : 'unknown'} evidence={fact.evidence} />
    </span>
  );
}

function ProfileLimits() {
  const profileId = useProjectSelector((p) => p.hardwareProfileId, 'fm1');
  let profile: HardwareProfile | null = null;
  try { profile = getHardwareProfile(profileId); } catch { profile = null; }
  if (!profile) return <span className="fm-resource-note">Unknown hardware profile “{profileId}”</span>;
  const { display, memory, audio } = profile;
  const size = display.width.value !== null && display.height.value !== null
    ? { value: `${display.width.value}×${display.height.value}`, confidence: display.width.confidence, evidence: display.width.evidence }
    : { value: null, confidence: 'unknown' as Confidence };
  return (
    <>
      <span className="fm-resource-target">{profile.name}</span>
      <Limit label="Display" fact={size} format={(v) => `${v}${display.colorFormat.value ? ` ${display.colorFormat.value}` : ''}`} />
      <Limit label="App flash" fact={memory.flashAppBytes} format={bytes} />
      <Limit label="RAM" fact={memory.ramBytes} format={bytes} />
      <Limit label="Audio" fact={audio.sampleRate} format={(v) => `${v} Hz`} />
    </>
  );
}

/** The always-visible footer: the budget package's resource bar when registered, otherwise a "not measured" note plus the target profile's display, flash, RAM and sample-rate limits with their confidence badges. */
export const ResourceBar = memo(function ResourceBar() {
  const Registered = getResourceBar();
  return (
    <footer className={Registered ? 'fm-resource-bar is-registered' : 'fm-resource-bar'} data-testid="resource-bar" data-engine={Registered ? 'loaded' : 'missing'}>
      <BarBoundary>
        {Registered ? <Registered /> : (
          <>
            <span className="fm-resource-note" data-testid="resource-engine-missing" title="Usage figures appear here once the budget package registers its resource bar. No usage is estimated without it.">
              <Gauge size={13} />
              Resource engine not loaded — usage is not measured
            </span>
            <span className="fm-toolbar-sep" />
            <span className="fm-muted">Target limits</span>
            <ProfileLimits />
          </>
        )}
      </BarBoundary>
    </footer>
  );
});
