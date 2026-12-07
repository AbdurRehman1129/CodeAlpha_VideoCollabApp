// Drawing helpers for the whiteboard (Phase 24). Pure functions, no React.
//
// A stroke is { id, color, size, points: [{ x, y }, ...] } where
//   x, y   are NORMALISED coordinates: 0..1 across the board's width / height
//   size   is the pen thickness in 1/1000 of the board's width
// Because nothing is stored in pixels, the same stroke looks the same on a phone, a laptop
// and after the window is resized (Phase 25 will send these strokes to the other people).

export const BOARD_ASPECT = 16 / 9; // every board has this shape on every device
export const DEFAULT_COLOR = '#111111';
export const DEFAULT_SIZE = 6;

// ----- pen and eraser (Phase 26) -----
export const ERASER_COLOR = '#ffffff'; // the board is white, so white ink erases
export const PEN_COLORS = [
  { value: '#111111', name: 'Black' },
  { value: '#e53935', name: 'Red' },
  { value: '#fb8c00', name: 'Orange' },
  { value: '#fdd835', name: 'Yellow' },
  { value: '#43a047', name: 'Green' },
  { value: '#1e88e5', name: 'Blue' },
  { value: '#8e24aa', name: 'Purple' },
  { value: '#6d4c41', name: 'Brown' },
];
export const PEN_SIZES = [3, 6, 12, 24]; // thin ... heavy (1/1000 of the board width)
const MIN_PEN_SIZE = 1;
const MAX_PEN_SIZE = 40;

// Values come from localStorage / the colour input: never trust them blindly
export const safeColor = (c) =>
  typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c) ? c.toLowerCase() : DEFAULT_COLOR;
export const safeSize = (n) =>
  typeof n === 'number' && Number.isFinite(n)
    ? Math.min(MAX_PEN_SIZE, Math.max(MIN_PEN_SIZE, n))
    : DEFAULT_SIZE;
// The eraser is wider than the pen of the same setting (the server accepts up to 100)
export const eraserSize = (penSize) => Math.min(100, Math.max(20, Math.round(safeSize(penSize) * 4)));
const MIN_MOVE_PX = 0.8; // ignore points closer than this to the previous one

export const clamp01 = (n) => Math.min(1, Math.max(0, n));

// Mouse/finger position on the screen -> normalised position on the board
export function pointFromEvent(clientX, clientY, rect) {
  return {
    x: clamp01((clientX - rect.left) / rect.width),
    y: clamp01((clientY - rect.top) / rect.height),
  };
}

// Biggest board of the right shape that fits into the free space
export function boardSize(availableWidth, availableHeight) {
  let width = availableWidth;
  let height = width / BOARD_ASPECT;
  if (height > availableHeight) {
    height = availableHeight;
    width = height * BOARD_ASPECT;
  }
  return { width: Math.floor(width), height: Math.floor(height) };
}

// True if the new point is far enough from the previous one to be worth keeping
export const movedEnough = (a, b, width, height) =>
  Math.hypot((a.x - b.x) * width, (a.y - b.y) * height) >= MIN_MOVE_PX;

const lineWidth = (stroke, width) => Math.max(1, (stroke.size * width) / 1000);

const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

function setPen(ctx, stroke, width) {
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.lineWidth = lineWidth(stroke, width);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
}

// A single tap: a round dot
function drawDot(ctx, stroke, width, height) {
  const p = stroke.points[0];
  setPen(ctx, stroke, width);
  ctx.beginPath();
  ctx.arc(p.x * width, p.y * height, lineWidth(stroke, width) / 2, 0, Math.PI * 2);
  ctx.fill();
}

// Smooth lines: instead of joining the raw points with straight lines (which looks jagged),
// we draw curves that END at the middle between two points and use the points themselves as
// curve controls. The path is:
//     p0 -> mid(p0,p1) -> curve(control p1) -> mid(p1,p2) -> curve(control p2) -> ... -> last
// The same shape is produced when drawing live (point by point) and when redrawing everything
// after a resize, so nothing "jumps".

// Draw ONLY the newest part of the stroke, right after a point was added (live drawing)
export function drawLatest(ctx, stroke, width, height) {
  const pts = stroke.points;
  const n = pts.length;
  if (n === 1) return drawDot(ctx, stroke, width, height);

  setPen(ctx, stroke, width);
  ctx.beginPath();
  if (n === 2) {
    const m = mid(pts[0], pts[1]);
    ctx.moveTo(pts[0].x * width, pts[0].y * height);
    ctx.lineTo(m.x * width, m.y * height);
  } else {
    const from = mid(pts[n - 3], pts[n - 2]);
    const to = mid(pts[n - 2], pts[n - 1]);
    ctx.moveTo(from.x * width, from.y * height);
    ctx.quadraticCurveTo(pts[n - 2].x * width, pts[n - 2].y * height, to.x * width, to.y * height);
  }
  ctx.stroke();
  return undefined;
}

// The finger/mouse was lifted: connect the last middle point to the very last point
export function drawEnd(ctx, stroke, width, height) {
  const pts = stroke.points;
  const n = pts.length;
  if (n < 2) return;
  const from = mid(pts[n - 2], pts[n - 1]);
  setPen(ctx, stroke, width);
  ctx.beginPath();
  ctx.moveTo(from.x * width, from.y * height);
  ctx.lineTo(pts[n - 1].x * width, pts[n - 1].y * height);
  ctx.stroke();
}

// Draw a whole stroke (used when the board is redrawn)
export function drawStroke(ctx, stroke, width, height) {
  const pts = stroke.points;
  const n = pts.length;
  if (n === 0) return;
  if (n === 1) return drawDot(ctx, stroke, width, height);

  setPen(ctx, stroke, width);
  ctx.beginPath();
  ctx.moveTo(pts[0].x * width, pts[0].y * height);
  const first = mid(pts[0], pts[1]);
  ctx.lineTo(first.x * width, first.y * height);
  for (let i = 1; i < n - 1; i += 1) {
    const end = mid(pts[i], pts[i + 1]);
    ctx.quadraticCurveTo(pts[i].x * width, pts[i].y * height, end.x * width, end.y * height);
  }
  ctx.lineTo(pts[n - 1].x * width, pts[n - 1].y * height);
  ctx.stroke();
  return undefined;
}

// Clear the board and draw every stroke again at the current size
export function redraw(ctx, strokes, width, height) {
  ctx.clearRect(0, 0, width, height);
  strokes.forEach((stroke) => drawStroke(ctx, stroke, width, height));
}
