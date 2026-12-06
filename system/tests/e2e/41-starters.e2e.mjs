// Offline starter creation through the real UI; all edits remain inspectable and undoable.
import assert from 'node:assert/strict';
export const tests = {
  async 'create a starter from Welcome, inspect it in Composer, edit and reopen it'({ launchApp }) {
    const a = await launchApp();
    try {
      const { page, tool } = a;
      await page.waitForSelector('[data-testid="welcome"]');
      const catalogue = await tool('project.templates', {});
      assert.equal(catalogue.ok, true);
      assert.equal(catalogue.data.templates.length, 12);
      await page.fill('[data-testid="new-project-name"]', 'Starter keys');
      await page.selectOption('[data-testid="new-project-template"]', 'dinghy-keys');
      await page.click('[data-testid="new-project-create"]');
      await page.waitForSelector('.fm-app:not([data-project="none"])');
      const snapshot = await tool('project.get', {});
      const project = snapshot.data.project;
      assert.equal(project.settings.starter.id, 'dinghy-keys');
      assert.equal(Object.keys(project.graphs).length, 1);
      assert.ok(Object.keys(project.screens).length > 0);
      await page.click('.fm-workspace-tabs [data-tab="deployment"]');
      await page.waitForSelector('[data-testid="starter-inspection"]');
      await page.click('[data-testid="starter-inspection"] summary');
      assert.match(await page.textContent('[data-testid="starter-inspection"] pre'), /Independent fBox-native/);
      const screenId = project.screenOrder[0];
      const edit = await tool('project.apply', { command: { label: 'Rename starter screen', ops: [{ op: 'set', path: ['screens', screenId, 'name'], value: 'Edited keys' }] } });
      assert.equal(edit.ok, true, JSON.stringify(edit));
      const inspection = await tool('composer.inspectStarter', {});
      assert.equal(inspection.data.screens[0].name, 'Edited keys');
      assert.equal((await tool('project.save', {})).ok, true);
      const path = snapshot.data.path;
      assert.equal((await tool('project.close', {})).ok, true);
      assert.equal((await tool('project.open', { path })).ok, true);
      assert.equal((await tool('composer.inspectStarter', {})).data.screens[0].name, 'Edited keys');
      await a.shot('starter-inspection');
      return { metrics: { templates: catalogue.data.templates.length, savedAndReopened: true } };
    } finally { await a.cleanup(); }
  },
};
