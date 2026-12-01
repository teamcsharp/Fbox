// The main window reopens where the operator left it (position, size, maximized), on the same monitor.
import assert from 'node:assert/strict';

export const tests = {
  async 'window position and size are restored on relaunch'({ launchApp }) {
    const a = await launchApp({ keep: true });
    const target = { x: 137, y: 91, width: 1234, height: 777 };
    try {
      await a.app.evaluate(({ BrowserWindow }, b) => BrowserWindow.getAllWindows()[0].setBounds(b), target);
      await new Promise((r) => setTimeout(r, 900)); // debounced save
    } finally { await a.app.close(); }
    const b = await launchApp({ userData: a.userData, workspace: a.workspace });
    try {
      const got = await b.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());
      for (const k of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(got[k] - target[k]) <= 16, `${k}: expected ~${target[k]}, got ${got[k]}`);
      return { metrics: { restored: got } };
    } finally { await b.cleanup(); }
  },
};
