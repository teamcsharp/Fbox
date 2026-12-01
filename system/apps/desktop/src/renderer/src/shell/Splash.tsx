/**
 * FM1box splash screen and logo (OP-11). The splash is shown at start-up until the shell is ready (it is
 * what BootScreen renders) and can be shown again from the app-icon menu, where a click or Escape
 * dismisses it. Everything is inline SVG + inline styles: no remote assets, CSP-clean.
 */
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

/** The FM1box mark: a stylised FM-1 (screen, encoders, keys). */
export function FmLogo({ size = 18, title }: { size?: number; title?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" role={title ? 'img' : undefined} aria-hidden={title ? undefined : true} aria-label={title} focusable="false">
      {title ? <title>{title}</title> : null}
      <rect x="1.5" y="4.5" width="29" height="23" rx="4" fill="#1c2027" stroke="currentColor" strokeOpacity=".55" />
      <rect x="5" y="8" width="9" height="9" rx="1.5" fill="#4c9bf5" />
      <rect x="6.6" y="9.6" width="5.8" height="1.6" rx=".8" fill="#0d1a2b" opacity=".7" />
      <circle cx="18.5" cy="10.5" r="2.1" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="25" cy="10.5" r="2.1" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="18.5" cy="16" r="1.4" fill="currentColor" opacity=".7" />
      <circle cx="25" cy="16" r="1.4" fill="currentColor" opacity=".7" />
      <g fill="currentColor" opacity=".9">
        {[0, 1, 2, 3, 4, 5, 6].map((i) => <rect key={i} x={5 + i * 3.25} y="20.5" width="2.5" height="4.5" rx=".6" />)}
      </g>
    </svg>
  );
}

const SPLASH_CSS = `
.fm-splash { position: relative; flex: 1 1 0; display: flex; align-items: center; justify-content: center; overflow: hidden;
  background: radial-gradient(1200px 600px at 30% 20%, #1d2a3d 0%, #14161a 55%, #0f1013 100%); color: #e8ebf0; user-select: none; }
.fm-splash.is-overlay { position: fixed; inset: 0; z-index: 2000; cursor: pointer; outline: none; }
.fm-splash-grid { position: absolute; inset: 0; opacity: .07; background-image: linear-gradient(#fff 1px, transparent 1px), linear-gradient(90deg, #fff 1px, transparent 1px); background-size: 40px 40px; }
.fm-splash-card { position: relative; display: flex; flex-direction: column; align-items: center; gap: 14px; text-align: center; padding: 40px; }
.fm-splash-logo { color: #cfd6e2; filter: drop-shadow(0 12px 30px rgba(76,155,245,.25)); }
.fm-splash-word { font-size: 46px; font-weight: 800; letter-spacing: -.02em; line-height: 1; }
.fm-splash-word span { color: #4c9bf5; font-weight: 500; }
.fm-splash-tag { font-size: 14px; color: #9aa4b4; max-width: 34em; }
.fm-splash-meta { font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-size: 11px; letter-spacing: .14em; text-transform: uppercase; color: #6f7a8c; }
.fm-splash-bar { width: 220px; height: 2px; background: rgba(255,255,255,.08); border-radius: 2px; overflow: hidden; margin-top: 10px; }
.fm-splash-bar > i { display: block; width: 40%; height: 100%; background: #4c9bf5; animation: fm-splash-run 1.2s ease-in-out infinite; }
@keyframes fm-splash-run { 0% { transform: translateX(-100%); } 100% { transform: translateX(260%); } }
.fm-splash-error { max-width: 640px; color: #ff8a8a; font-size: 13px; user-select: text; }
.fm-splash-hint { font-size: 12px; color: #7d8798; margin-top: 6px; }
@media (prefers-reduced-motion: reduce) { .fm-splash-bar > i { animation: none; width: 100%; } }
`;

/** Splash content. `overlay` covers the whole window and is dismissed by a click or Escape. */
export function SplashScreen({ mode, error, onDismiss }: { mode: 'boot' | 'overlay'; error?: string | null; onDismiss?: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const version = (globalThis as { fm1box?: { appVersion?: string; platform?: string; arch?: string } }).fm1box;
  useEffect(() => { if (mode === 'overlay') ref.current?.focus({ preventScroll: true }); }, [mode]);
  const body = (
    <div
      ref={ref}
      className={`fm-splash${mode === 'overlay' ? ' is-overlay' : ''}`}
      data-testid={mode === 'overlay' ? 'splash-overlay' : 'splash'}
      role={mode === 'overlay' ? 'dialog' : 'status'}
      aria-label="FM1box splash screen"
      aria-modal={mode === 'overlay' ? true : undefined}
      tabIndex={mode === 'overlay' ? -1 : undefined}
      title={mode === 'overlay' ? 'Click or press Escape to close' : undefined}
      onClick={mode === 'overlay' ? () => onDismiss?.() : undefined}
      onKeyDown={mode === 'overlay' ? (e) => { e.stopPropagation(); if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onDismiss?.(); } } : undefined}
    >
      <style>{SPLASH_CSS}</style>
      <div className="fm-splash-grid" />
      <div className="fm-splash-card">
        <span className="fm-splash-logo"><FmLogo size={96} /></span>
        <div className="fm-splash-word">FM1<span>box</span></div>
        <div className="fm-splash-tag">Firmware creation studio for the M-VAVE FM-1 — screens, sound, motion, emulator and device tools in one local app.</div>
        <div className="fm-splash-meta" data-testid="splash-version">{[version?.appVersion && `v${version.appVersion}`, version?.platform && `${version.platform}/${version.arch ?? ''}`].filter(Boolean).join(' · ') || 'FM1box'}</div>
        {error ? <div className="fm-splash-error" role="alert">FM1box could not connect to its project service: {error}</div>
          : mode === 'boot' ? <><div className="fm-splash-bar" aria-hidden="true"><i /></div><div className="fm-splash-hint">Starting…</div></>
          : <div className="fm-splash-hint">Click anywhere or press Esc to continue</div>}
      </div>
    </div>
  );
  return mode === 'overlay' ? createPortal(body, document.body) : body;
}
