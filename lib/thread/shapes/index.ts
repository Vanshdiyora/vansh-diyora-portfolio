/*
 * Thread shapes — pure geometry builders for The Living Thread.
 *
 * Every function returns a DOCUMENT-space polyline (interleaved x, y Float32Array) with
 * dense, roughly even spacing. Callers resample to the engine's point count with
 * `resample()` from '../geometry' and morph index-by-index. Only `textOutline` touches
 * the DOM.
 */
export { textOutline } from './text-outline';
export type { TextOutlineOptions } from './text-outline';
export { line, slackLine, wave, rectBorder } from './basic';
export { lissajous } from './lissajous';
export { knotChain } from './knots';
export type { KnotAnchor } from './knots';
export { hangingRail } from './rail';
export { timeline } from './timeline';
export type { TimelineMarker } from './timeline';
export { envelope } from './envelope';
export { signature } from './signature';
export { snapped } from './snapped';
