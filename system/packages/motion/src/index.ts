/**
 * @fm1box/motion — screen-flow state graph, transitions and timeline (pure entry: no node:, DOM or React).
 *
 *   guard.ts     guard-expression language for FlowEdge.condition (parser, evaluator, bytecode)
 *   flow.ts      trigger parsing, flow validation, deterministic state-machine simulator
 *   easing.ts    fixed-point (Q15) easing shared with the C runtime
 *   motion.ts    presets -> tracks, sampling, RGB565 compositor (full frame and band)
 *   cost.ts      ESTIMATED cost of a motion on a band-rendering target
 *   emit.ts      C tables + runtime (`native/fm1box_flow.{h,c}`), with a table round-trip parser
 *   flowview.ts  view model of the flow graph (layout, labels, per-node / per-edge findings)
 *   timeline.ts  timeline geometry and keyframe editing
 *   commands.ts  flow/motion Commands not yet in @fm1box/project-model
 *
 * `./node` registers the flow.* / motion.* tools; `./ui` registers the Flow Editor and Timeline panels.
 */
export const PACKAGE = '@fm1box/motion';

export * from './guard';
export * from './easing';
export * from './motion';
export * from './flow';
export * from './flowview';
export * from './cost';
export * from './emit';
export * from './timeline';
export * from './commands';
export { FM1BOX_FLOW_C, FM1BOX_FLOW_H } from './native-runtime';
