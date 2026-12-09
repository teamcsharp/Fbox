/**
 * @fm1box/canvas — pixel-accurate screen designer core (pure: no DOM, React or node APIs).
 *
 *   color        RGB565 colour utilities, toRGBA(), pixel hashing
 *   fonts        built-in bitmap fonts + text measuring / wrapping / ellipsis
 *   displaylist  display-list IR, integer trig, wire encoding
 *   raster       deterministic software rasterizer (full frame and device-style bands)
 *   widgets      widget library (prop schemas, inspector fields, bindable props, renderers)
 *   compile      screen -> template (ops + binding slots + patches) -> display list; cost estimates
 *   png          PNG decode/encode, RGBA -> RGB565 / 1-bit conversion
 *   geometry     editor geometry (hit-test, snap, align, distribute, resize, z-order, clipboard, groups, focus)
 *   interaction  pointer / keyboard state machine of the editor
 *   edit         command builders for screen edits
 *   navigation   hardware navigation preview (encoder / buttons / push / Shift over the focus order)
 *   layout       describe / validate / layout-spec -> widgets
 *   emitc        C table emission for the firmware band renderer (native/fm1box_gfx.c)
 *   mesh2d       2D instrument meshes (Blender paste payload, vertex-group animation channels)
 */
export const PACKAGE = '@fm1box/canvas';

export * from './color';
export * from './fonts';
export * from './displaylist';
export * from './raster';
export * from './widgets';
export * from './compile';
export * from './png';
export * from './geometry';
export * from './interaction';
export * from './edit';
export * from './navigation';
export * from './layout';
export * from './emitc';
export * from './mesh2d';
