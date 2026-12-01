/**
 * App-icon menu at the top-left (OP-11): the fBox icon + wordmark open a menu with the splash screen,
 * the welcome screen (also over an open project), one-click "Flash firmware to FM-1…" (OP-18), the changelog,
 * the documentation and About.
 * The overlays it opens live here, so they work in every state of the shell.
 */
import { memo, useEffect, type MouseEvent as ReactMouseEvent } from 'react';
import { create } from 'zustand';
import { BookOpen, Info, Rocket, ScrollText, Sparkles, Zap } from 'lucide-react';
import { Button, Modal, formatKeys, getDialog, openContextMenu, registerCommand, useDialog, useTool, type MenuItem } from '@fm1box/editor/ui';

/** One-click flash dialog of @fm1box/bridge/ui (also File → Flash firmware…, commands.ts). */
const FLASH_DIALOG_ID = 'bridge.flash';
import { FmLogo, SplashScreen } from './Splash';
import { Welcome } from './Welcome';

type Overlay = 'splash' | 'welcome' | 'about' | null;
/** Which app-menu overlay is open. */
export const useAppOverlay = create<{ overlay: Overlay; show: (o: Overlay) => void }>((set) => ({ overlay: null, show: (overlay) => set({ overlay }) }));

const APPMENU_CSS = `
.fm-appmenu-btn { display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 8px 0 4px; margin-right: 6px; border: 1px solid transparent; border-radius: 6px; background: transparent; color: var(--fm-text-strong); cursor: pointer; font: inherit; }
.fm-appmenu-btn:hover, .fm-appmenu-btn[aria-expanded="true"] { background: var(--fm-panel-2); border-color: var(--fm-border); }
.fm-appmenu-btn:focus-visible { outline: none; box-shadow: var(--fm-focus); }
.fm-appmenu-btn .fm-brand { margin-right: 0; }
/* narrow windows (minimum 1100 px): icon only, like the other title-bar labels, so the workspace switcher is never clipped */
@media (max-width: 1320px) { .fm-appmenu-btn .fm-brand { display: none; } .fm-appmenu-btn { padding: 0 4px; } }
.fm-about { display: flex; flex-direction: column; gap: 14px; }
.fm-about-head { display: flex; gap: 14px; align-items: center; }
.fm-about-head h2 { margin: 0; font-size: 22px; }
.fm-about-head h2 span { color: var(--fm-accent); font-weight: 500; }
.fm-about table { width: 100%; border-collapse: collapse; }
.fm-about th { text-align: left; color: var(--fm-muted); font-weight: 400; padding: 3px 10px 3px 0; width: 38%; }
.fm-about td { padding: 3px 0; font-family: var(--fm-mono); font-size: var(--fm-font-size-sm); }
.fm-about-actions { display: flex; gap: 8px; flex-wrap: wrap; }
`;

function openMenu(e: ReactMouseEvent<HTMLButtonElement>): void {
  const r = e.currentTarget.getBoundingClientRect();
  const show = useAppOverlay.getState().show;
  const items: MenuItem[] = [
    { id: 'appmenu.splash', label: 'Splash screen', icon: <Sparkles size={13} />, onSelect: () => show('splash') },
    { id: 'appmenu.welcome', label: 'Welcome screen', icon: <Rocket size={13} />, onSelect: () => show('welcome') },
    { separator: true },
    { id: 'appmenu.flash', label: 'Flash firmware to FM-1…', icon: <Zap size={13} />, shortcut: formatKeys('Mod+Shift+F'), disabled: !getDialog(FLASH_DIALOG_ID), onSelect: () => useDialog.getState().show(FLASH_DIALOG_ID, {}) },
    { separator: true },
    { id: 'appmenu.changelog', label: 'Changelog', icon: <ScrollText size={13} />, disabled: !getDialog('docs.changelog'), onSelect: () => useDialog.getState().show('docs.changelog') },
    { id: 'appmenu.docs', label: 'Documentation', icon: <BookOpen size={13} />, shortcut: 'F1', disabled: !getDialog('docs.browser'), onSelect: () => useDialog.getState().show('docs.browser') },
    { separator: true },
    { id: 'appmenu.about', label: 'About fBox', icon: <Info size={13} />, onSelect: () => show('about') },
  ];
  openContextMenu({ x: r.left, y: r.bottom + 2 }, items, { minWidth: 220 });
}

interface AppInfo { version: string; platform: string; arch: string; electron: string; chrome: string; node: string; packaged: boolean }

function About({ onClose }: { onClose: () => void }) {
  const info = useTool<AppInfo>('app.info', {});
  const docs = useTool<{ thirdPartyNotices: string[] }>('app.docs.list', {});
  const v = info.data;
  const openDoc = (doc: string) => { onClose(); useDialog.getState().show('docs.browser', { doc }); };
  return (
    <Modal title="About fBox" onClose={onClose} width={520} testId="about-dialog">
      <div className="fm-about">
        <div className="fm-about-head"><FmLogo size={48} /><div><h2>f<span>Box</span></h2><div className="fm-muted">Firmware creation studio for the M-VAVE FM-1</div></div></div>
        <table>
          <tbody>
            <tr><th>Version</th><td data-testid="about-version">{v?.version ?? (globalThis as { fm1box?: { appVersion?: string } }).fm1box?.appVersion ?? '…'}</td></tr>
            <tr><th>Build</th><td>{v ? `${v.packaged ? 'packaged' : 'development'} · ${v.platform}/${v.arch}` : '…'}</td></tr>
            <tr><th>Electron · Chromium · Node</th><td>{v ? `${v.electron} · ${v.chrome} · ${v.node}` : '…'}</td></tr>
            <tr><th>Third-party notices</th><td>{docs.data ? (docs.data.thirdPartyNotices.length ? docs.data.thirdPartyNotices.join(', ') : 'none bundled') : '…'}</td></tr>
          </tbody>
        </table>
        <div className="fm-about-actions">
          <Button title="Open the licence audit of fBox and its components" disabled={!getDialog('docs.browser')} onClick={() => openDoc('licenses.md')}>Licences</Button>
          <Button title="Open the product changelog" disabled={!getDialog('docs.changelog')} onClick={() => { onClose(); useDialog.getState().show('docs.changelog'); }}>Changelog</Button>
          <Button variant="primary" title="Close" onClick={onClose}>Close</Button>
        </div>
      </div>
    </Modal>
  );
}

/** Splash / welcome / about overlays opened from the app menu. */
function AppOverlays() {
  const overlay = useAppOverlay((s) => s.overlay);
  const show = useAppOverlay((s) => s.show);
  const close = () => show(null);
  if (overlay === 'splash') return <SplashScreen mode="overlay" onDismiss={close} />;
  if (overlay === 'welcome') return <Modal title="Welcome" onClose={close} width={760} height={720} testId="welcome-dialog"><Welcome overlay onDone={close} /></Modal>;
  if (overlay === 'about') return <About onClose={close} />;
  return null;
}

/** The top-left fBox icon button (with the wordmark) and its overlays. */
export const AppMenu = memo(function AppMenu() {
  useEffect(() => {
    const offs = [
      registerCommand({ id: 'shell.showSplash', title: 'Splash screen', group: 'Help', separator: true, run: () => useAppOverlay.getState().show('splash') }),
      registerCommand({ id: 'shell.showWelcome', title: 'Welcome screen', group: 'Help', run: () => useAppOverlay.getState().show('welcome') }),
      registerCommand({ id: 'shell.about', title: 'About fBox', group: 'Help', run: () => useAppOverlay.getState().show('about') }),
    ];
    return () => { for (const off of offs) off(); };
  }, []);
  return (
    <>
      <style>{APPMENU_CSS}</style>
      <button type="button" className="fm-appmenu-btn" data-testid="app-menu" aria-haspopup="menu" aria-label="fBox menu" title="fBox menu: splash screen, welcome screen, flash firmware to FM-1, changelog, documentation, about" onClick={openMenu}>
        <FmLogo size={18} />
        <span className="fm-brand">f<span>Box</span></span>
      </button>
      <AppOverlays />
    </>
  );
});
