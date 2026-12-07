import { useCallback, useEffect, useRef } from 'react';
import {
  boardSize,
  DEFAULT_COLOR,
  DEFAULT_SIZE,
  drawEnd,
  drawLatest,
  movedEnough,
  pointFromEvent,
  redraw,
} from '../lib/whiteboardDraw.js';

const newStrokeId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

// Whiteboard (Phase 24: drawing on your own screen).
// It stays mounted while hidden, so what you drew is still there when you open it again.
//
// Pixel size of the board changes with the window, but the strokes are stored in
// normalised 0..1 coordinates (see lib/whiteboardDraw.js), so a resize or a phone rotation
// only redraws them at the new size.
export default function Whiteboard({ open, onClose }) {
  const stageRef = useRef(null);
  const canvasRef = useRef(null);
  const strokesRef = useRef([]); // every finished or running stroke
  const currentRef = useRef(null); // the stroke being drawn right now
  const pointerRef = useRef(null); // id of the finger/mouse that is drawing
  const sizeRef = useRef({ width: 0, height: 0 }); // board size in CSS pixels

  const getCtx = () => (canvasRef.current ? canvasRef.current.getContext('2d') : null);

  // Fit the board into the free space, make the canvas sharp on retina screens, redraw
  const layout = useCallback(() => {
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    if (!stage || !canvas) return;
    const { width, height } = boardSize(stage.clientWidth, stage.clientHeight);
    if (width < 10 || height < 10) return; // hidden or not laid out yet

    const dpr = window.devicePixelRatio || 1;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    canvas.width = Math.round(width * dpr); // resizing the canvas also clears it
    canvas.height = Math.round(height * dpr);
    sizeRef.current = { width, height };

    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); // from here on we draw in CSS pixels
    redraw(ctx, strokesRef.current, width, height);
  }, []);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return undefined;
    const observer = new ResizeObserver(layout); // window resize, rotation, panels opening
    observer.observe(stage);
    layout();
    return () => observer.disconnect();
  }, [layout]);

  // The board was just shown: the stage has a size now
  useEffect(() => {
    if (open) layout();
  }, [open, layout]);

  // ----- drawing -----

  const toPoint = (event) => pointFromEvent(event.clientX, event.clientY, canvasRef.current.getBoundingClientRect());

  const onPointerDown = (e) => {
    if (pointerRef.current !== null) return; // already drawing with another finger
    if (e.pointerType === 'mouse' && e.button !== 0) return; // left button only
    const ctx = getCtx();
    if (!ctx) return;

    e.currentTarget.setPointerCapture(e.pointerId); // keep receiving moves outside the canvas
    pointerRef.current = e.pointerId;

    const stroke = { id: newStrokeId(), color: DEFAULT_COLOR, size: DEFAULT_SIZE, points: [toPoint(e)] };
    currentRef.current = stroke;
    strokesRef.current.push(stroke);
    drawLatest(ctx, stroke, sizeRef.current.width, sizeRef.current.height);
  };

  const onPointerMove = (e) => {
    const stroke = currentRef.current;
    if (!stroke || e.pointerId !== pointerRef.current) return;
    const ctx = getCtx();
    const { width, height } = sizeRef.current;

    // The browser can batch several positions into one event: use them all for smooth lines
    const events = e.nativeEvent.getCoalescedEvents ? e.nativeEvent.getCoalescedEvents() : [];
    (events.length ? events : [e.nativeEvent]).forEach((ev) => {
      const point = toPoint(ev);
      const last = stroke.points[stroke.points.length - 1];
      if (!movedEnough(last, point, width, height)) return;
      stroke.points.push(point);
      drawLatest(ctx, stroke, width, height);
    });
  };

  const endStroke = (e) => {
    const stroke = currentRef.current;
    if (!stroke || e.pointerId !== pointerRef.current) return;
    const ctx = getCtx();
    const { width, height } = sizeRef.current;

    if (e.type === 'pointerup') {
      const point = toPoint(e);
      const last = stroke.points[stroke.points.length - 1];
      if (movedEnough(last, point, width, height)) {
        stroke.points.push(point);
        drawLatest(ctx, stroke, width, height);
      }
    }
    drawEnd(ctx, stroke, width, height);
    currentRef.current = null;
    pointerRef.current = null;
  };

  const clearBoard = () => {
    strokesRef.current = [];
    currentRef.current = null;
    pointerRef.current = null;
    const { width, height } = sizeRef.current;
    const ctx = getCtx();
    if (ctx && width) ctx.clearRect(0, 0, width, height);
  };

  return (
    <section className={`whiteboard ${open ? 'open' : ''}`} aria-label="Whiteboard">
      <div className="board-toolbar">
        <strong>Whiteboard</strong>
        <div className="board-tools">
          <button className="secondary small-btn" onClick={clearBoard}>
            Clear
          </button>
          <button className="secondary small-btn" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
      <div className="board-stage" ref={stageRef}>
        <canvas
          ref={canvasRef}
          className="board-canvas"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endStroke}
          onPointerCancel={endStroke}
        />
      </div>
    </section>
  );
}
