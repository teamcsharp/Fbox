import { expect, it } from 'vitest';
import { compileGraph } from '@fm1box/instruments';
import { compileTemplate, resolveTemplate, renderToBuffer } from '@fm1box/canvas';
import { cmd, Project, ProjectStore } from '@fm1box/project-model';
import { STARTER_TEMPLATES, createStarterProject, inspectStarterProject } from './starters';

it.each(STARTER_TEMPLATES)('$id creates an editable, valid project with working graphs and screens', (template) => {
  const project = createStarterProject(template.id, template.name);
  expect(Project.safeParse(project).success).toBe(true);
  for (const graph of Object.values(project.graphs)) expect(compileGraph(graph).ok).toBe(true);
  for (const screen of Object.values(project.screens)) {
    const compiled = compileTemplate(project, screen.id);
    expect(renderToBuffer(resolveTemplate(compiled))).toHaveLength(240 * 240);
    for (const widget of screen.widgets) {
      expect(widget.x + widget.w).toBeLessThanOrEqual(240);
      expect(widget.y + widget.h).toBeLessThanOrEqual(240);
      for (const binding of Object.values(widget.bindings)) if (binding.source === 'param') {
        expect(Object.values(project.graphs).some((g) => g.params.some((p) => `${g.id}.${p.id}` === binding.ref))).toBe(true);
      }
    }
  }
  const store = new ProjectStore(project);
  const screenId = project.screenOrder[0]!;
  store.apply(cmd.renameScreen(screenId, 'My edited screen'));
  expect(inspectStarterProject(store.project).screens[0]!.name).toBe('My edited screen');
  store.undo();
  expect(store.project.screens[screenId]!.name).toBe(template.name);
  const second = createStarterProject(template.id, 'Another');
  expect(second.id).not.toBe(project.id);
  expect(second.screenOrder[0]).not.toBe(screenId);
});

it('rejects unknown templates', () => {
  expect(() => createStarterProject('missing', 'No project')).toThrow('Unknown starter');
});
