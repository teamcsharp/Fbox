/**
 * Flow/motion edits that `@fm1box/project-model` `cmd` does not cover yet (state variables, detaching a
 * motion while deleting it, coalesced motion edits). They are plain Commands for ProjectStore.apply().
 *
 * NOTE for the project-model owner: these belong in `commands.ts` next to `cmd.addFlowEdge`; they live
 * here only because this package may not edit that file. Signatures are written so they can move as-is.
 */
import { cmd, type Command, type Motion, type Op, type Project } from '@fm1box/project-model';

export const motionCmd = {
  /** Declare a state variable or change the initial value of an existing one. */
  setFlowVariable: (project: Project, name: string, initial: number): Command => {
    const idx = project.flow.variables.findIndex((v) => v.name === name);
    if (idx >= 0) return { label: `Set variable "${name}"`, coalesceKey: `flow-var:${name}`, ops: [{ op: 'set', path: ['flow', 'variables', idx, 'initial'], value: initial }] };
    return { label: `Add variable "${name}"`, ops: [{ op: 'insert', path: ['flow', 'variables'], index: project.flow.variables.length, value: { name, initial } }] };
  },
  removeFlowVariable: (project: Project, name: string): Command => {
    const idx = project.flow.variables.findIndex((v) => v.name === name);
    if (idx < 0) throw new Error(`State variable "${name}" not found`);
    return { label: `Delete variable "${name}"`, ops: [{ op: 'remove', path: ['flow', 'variables'], index: idx }] };
  },
  /** Save a motion; edits sharing a `coalesceKey` (one drag, one text field) merge into one undo step. */
  putMotion: (motion: Motion, coalesceKey?: string, label?: string): Command => ({ ...cmd.putMotion(motion), ...(label ? { label } : {}), coalesceKey }),
  /** Create a motion and assign it to a transition in one undo step. */
  putMotionOnEdge: (project: Project, motion: Motion, edgeId: string): Command => ({
    label: `Add motion "${motion.name}"`,
    ops: [...cmd.putMotion(motion).ops, ...cmd.updateFlowEdge(project, edgeId, { motionId: motion.id }).ops],
  }),
  /** Delete a motion and clear it from every transition that uses it, in one undo step. */
  removeMotionAndDetach: (project: Project, motionId: string): Command => {
    const ops: Op[] = [];
    project.flow.edges.forEach((e, idx) => {
      if (e.motionId === motionId) ops.push({ op: 'set', path: ['flow', 'edges', idx, 'motionId'], value: undefined });
    });
    ops.push(...cmd.removeMotion(motionId).ops);
    return { label: 'Delete motion', ops };
  },
};
