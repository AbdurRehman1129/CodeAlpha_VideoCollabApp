// The "camera" of the whiteboard (Phase 25): zoom and move over the board.
// Pure functions, no React.
//
// The board itself never changes: it is always 16:9 and strokes stay in normalised 0..1
// coordinates, so everybody shares the same drawing. Each person only chooses how much of it
// they look at:
//   zoom     1 = the whole board fits on screen, 2 = twice as big, ...
//   cx, cy   the board point (0..1) that is in the middle of the screen
//   layout   { stageW, stageH, bw, bh }: free screen space and the board size at zoom 1
// So on a phone held upright you can zoom in and have a big drawing area.

import { boardSize, clamp01 } from './whiteboardDraw.js';

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 6;
const MARGIN = 8; // space around the board at zoom 1

export const DEFAULT_VIEW = { zoom: 1, cx: 0.5, cy: 0.5 };

export function fitLayout(stageW, stageH) {
  const { width, height } = boardSize(stageW - 2 * MARGIN, stageH - 2 * MARGIN);
  return { stageW, stageH, bw: width, bh: height };
}

const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

// Keep the view sane: zoom in range, and never scroll away from the board
export function clampView(view, layout) {
  const zoom = clamp(view.zoom, MIN_ZOOM, MAX_ZOOM);
  const axis = (center, stage, board) => {
    const visible = stage / (board * zoom); // fraction of the board that is on screen
    return visible >= 1 ? 0.5 : clamp(center, visible / 2, 1 - visible / 2);
  };
  return {
    zoom,
    cx: axis(view.cx, layout.stageW, layout.bw),
    cy: axis(view.cy, layout.stageH, layout.bh),
  };
}

// Screen position (CSS pixels inside the canvas) -> board position (0..1, may be outside)
export function screenToBoard(sx, sy, view, layout) {
  return {
    x: (sx - layout.stageW / 2) / (layout.bw * view.zoom) + view.cx,
    y: (sy - layout.stageH / 2) / (layout.bh * view.zoom) + view.cy,
  };
}

// Same as above but kept on the board (used for drawing)
export function screenToBoardClamped(sx, sy, view, layout) {
  const p = screenToBoard(sx, sy, view, layout);
  return { x: clamp01(p.x), y: clamp01(p.y) };
}

// Zoom by `factor` while the board point under (sx, sy) stays under the finger/cursor
export function zoomAt(view, layout, sx, sy, factor) {
  const zoom = clamp(view.zoom * factor, MIN_ZOOM, MAX_ZOOM);
  const anchor = screenToBoard(sx, sy, view, layout);
  return clampView(
    {
      zoom,
      cx: anchor.x - (sx - layout.stageW / 2) / (layout.bw * zoom),
      cy: anchor.y - (sy - layout.stageH / 2) / (layout.bh * zoom),
    },
    layout
  );
}

// Two-finger gesture: zoom by the change of finger distance, move with the middle point
export function pinchView(initView, layout, initMid, curMid, initDist, curDist) {
  const zoom = clamp(initView.zoom * (curDist / Math.max(initDist, 1)), MIN_ZOOM, MAX_ZOOM);
  const anchor = screenToBoard(initMid.x, initMid.y, initView, layout);
  return clampView(
    {
      zoom,
      cx: anchor.x - (curMid.x - layout.stageW / 2) / (layout.bw * zoom),
      cy: anchor.y - (curMid.y - layout.stageH / 2) / (layout.bh * zoom),
    },
    layout
  );
}

// Move the view by a number of screen pixels (dragging, mouse wheel)
export function panBy(view, layout, dxPx, dyPx) {
  return clampView(
    {
      zoom: view.zoom,
      cx: view.cx + dxPx / (layout.bw * view.zoom),
      cy: view.cy + dyPx / (layout.bh * view.zoom),
    },
    layout
  );
}

// Set the canvas matrix so that we can draw in "board pixels" (0..bw, 0..bh)
export function applyView(ctx, view, layout, dpr) {
  const scale = dpr * view.zoom;
  ctx.setTransform(
    scale,
    0,
    0,
    scale,
    dpr * (layout.stageW / 2 - view.cx * layout.bw * view.zoom),
    dpr * (layout.stageH / 2 - view.cy * layout.bh * view.zoom)
  );
}

// Clip to the board so thick lines at the edge do not spill onto the dark background
export function clipToBoard(ctx, layout) {
  ctx.beginPath();
  ctx.rect(0, 0, layout.bw, layout.bh);
  ctx.clip();
}
