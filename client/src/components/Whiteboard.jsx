import { useCallback, useEffect, useRef, useState } from 'react';
import usePersistentState from '../hooks/usePersistentState.js';
import {
  BOARD_ASPECT,
  DEFAULT_COLOR,
  DEFAULT_SIZE,
  ERASER_COLOR,
  PEN_COLORS,
  PEN_SIZES,
  drawEnd,
  drawLatest,
  drawStroke,
  eraserSize,
  movedEnough,
  safeColor,
  safeSize,
} from '../lib/whiteboardDraw.js';
import {
  applyView,
  clampView,
  clipToBoard,
  DEFAULT_VIEW,
  fitLayout,
  panBy,
  pinchView,
  screenToBoardClamped,
  zoomAt,
} from '../lib/whiteboardView.js';
import {
  applyDraw,
  applyHistory,
  clearStore,
  createStore,
  removeRemoteStroke,
  StrokeSender,
  trimStore,
} from '../lib/whiteboardSync.js';
import { StrokeGate } from '../lib/strokeGate.js';

const newStrokeId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const ZOOM_STEP = 1.4;

// Whiteboard (Phase 27: late joiners get the existing drawing. Phase 26: shared live, zoom and move, pen colours and sizes, eraser, clear).
//
//  - Drawing: one finger, the mouse (left button) or a pen.
//  - Phones: two fingers zoom and move the board, so even an upright phone gets a big drawing
//    area. Laptop: Ctrl + mouse wheel (or trackpad pinch) zooms, the wheel moves, right mouse
//    button drag moves, and the +/- buttons work too.
//  - Strokes are stored and sent in normalised 0..1 coordinates, so zooming and screen size
//    only change how the same drawing is looked at.
// The component stays mounted while hidden: strokes from other people keep arriving.
export default function Whiteboard({
  open,
  onClose,
  sendDraw,
  subscribeDraw,
  sendClear,
  subscribeClear,
  subscribeHistory,
  sendUndo,
  subscribeUndo,
  board = { ownerSocketId: null, ownerName: '', participantsCanDraw: true, mine: false, message: '', seq: 0 },
  isHost = false,
  claimBoard,
  releaseBoard,
  setParticipantsCanDraw,
}) {
  const stageRef = useRef(null);
  const canvasRef = useRef(null);
  const storeRef = useRef(createStore()); // every stroke on the board, mine and remote
  const viewRef = useRef({ ...DEFAULT_VIEW });
  const layoutRef = useRef({ stageW: 0, stageH: 0, bw: 0, bh: 0 });
  const openRef = useRef(open);
  openRef.current = open;
  const portraitRef = useRef(null);
  const frameRef = useRef(0);

  const senderRef = useRef(null);
  const strokeRef = useRef(null); // the stroke I am drawing right now
  const drawPointerRef = useRef(null); // id of the finger/mouse that draws
  const pointersRef = useRef(new Map()); // all touching pointers: id -> { x, y } (canvas pixels)
  const gestureRef = useRef(null); // running two-finger gesture
  const panRef = useRef(null); // running mouse drag-move
  const lockRef = useRef(false); // after a gesture: no drawing until every finger is lifted
  const finishStrokeRef = useRef(() => {});
  const gateRef = useRef(null); // StrokeGate of the stroke I am drawing (touch: waits for a 2nd finger)

  // Pen settings (remembered on this device)
  const [tool, setTool] = usePersistentState('vc:boardTool', 'pen'); // 'pen' | 'eraser'
  const [color, setColor] = usePersistentState('vc:boardColor', DEFAULT_COLOR);
  const [size, setSize] = usePersistentState('vc:boardSize', DEFAULT_SIZE);
  const penRef = useRef({ tool, color, size });
  penRef.current = { tool, color, size };
  const [confirmClear, setConfirmClear] = useState(false); // "Clear" asks once more
  const [notice, setNotice] = useState(''); // e.g. "Ali cleared the board"

  // Drawing turn: only the person who holds it can draw or clear; everybody else watches
  // (they can still zoom and move their own view). The server enforces the same rule.
  const mine = board.mine;
  const mineRef = useRef(mine);
  mineRef.current = mine;
  const [claiming, setClaiming] = useState(false);

  // Undo / redo of MY strokes (the ones I drew in this visit). Undo removes the stroke for
  // everybody; redo draws it again on top.
  const undoRef = useRef([]); // my finished strokes, oldest first
  const redoRef = useRef([]); // strokes I took back
  const redoTimerRef = useRef(null);
  const [counts, setCounts] = useState({ undo: 0, redo: 0 });
  const syncCounts = () => setCounts({ undo: undoRef.current.length, redo: redoRef.current.length });
  const resetHistory = () => {
    undoRef.current = [];
    redoRef.current = [];
    if (redoTimerRef.current) clearTimeout(redoTimerRef.current);
    redoTimerRef.current = null;
    syncCounts();
  };
  const someoneElse = board.ownerSocketId !== null && !mine;
  const canClaim = !someoneElse && (isHost || board.participantsCanDraw);

  const dpr = () => window.devicePixelRatio || 1;

  // ----- painting -----

  // Draw the newest piece of a stroke on top of what is there (no full redraw)
  const paintLatest = (stroke, done) => {
    const canvas = canvasRef.current;
    const layout = layoutRef.current;
    if (!canvas || !layout.bw || !openRef.current) return;
    const ctx = canvas.getContext('2d');
    ctx.save();
    applyView(ctx, viewRef.current, layout, dpr());
    clipToBoard(ctx, layout);
    drawLatest(ctx, stroke, layout.bw, layout.bh);
    if (done) drawEnd(ctx, stroke, layout.bw, layout.bh);
    ctx.restore();
  };

  // Draw a whole stroke on top of what is there (used when a stroke becomes visible)
  const paintWhole = (stroke) => {
    const canvas = canvasRef.current;
    const layout = layoutRef.current;
    if (!canvas || !layout.bw || !openRef.current) return;
    const ctx = canvas.getContext('2d');
    ctx.save();
    applyView(ctx, viewRef.current, layout, dpr());
    clipToBoard(ctx, layout);
    drawStroke(ctx, stroke, layout.bw, layout.bh);
    ctx.restore();
  };

  // Clear everything and draw the board and all strokes at the current zoom
  const paintAll = useCallback(() => {
    const canvas = canvasRef.current;
    const layout = layoutRef.current;
    if (!canvas || !layout.bw) return;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    applyView(ctx, viewRef.current, layout, dpr());
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, layout.bw, layout.bh);
    ctx.save();
    clipToBoard(ctx, layout);
    storeRef.current.strokes.forEach((stroke) => drawStroke(ctx, stroke, layout.bw, layout.bh));
    ctx.restore();
  }, []);

  // At most one repaint per screen frame while zooming/moving
  const schedulePaint = useCallback(() => {
    if (frameRef.current) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = 0;
      paintAll();
    });
  }, [paintAll]);

  const setView = useCallback(
    (view) => {
      viewRef.current = clampView(view, layoutRef.current);
      schedulePaint();
    },
    [schedulePaint]
  );

  // ----- size of the screen area -----

  const layout = useCallback(() => {
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    if (!stage || !canvas) return;
    const stageW = stage.clientWidth;
    const stageH = stage.clientHeight;
    if (stageW < 20 || stageH < 20) return; // hidden or not laid out yet

    const ratio = dpr();
    canvas.width = Math.round(stageW * ratio); // resizing also clears the canvas
    canvas.height = Math.round(stageH * ratio);
    layoutRef.current = fitLayout(stageW, stageH);

    // Phone rotated: start again with the whole board in view. Otherwise keep the zoom.
    const portrait = stageH > stageW;
    if (portraitRef.current !== null && portraitRef.current !== portrait) {
      viewRef.current = { ...DEFAULT_VIEW };
    }
    portraitRef.current = portrait;
    viewRef.current = clampView(viewRef.current, layoutRef.current);
    paintAll();
  }, [paintAll]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return undefined;
    const observer = new ResizeObserver(layout); // resize, rotation, side panels opening
    observer.observe(stage);
    layout();
    return () => observer.disconnect();
  }, [layout]);

  // The board was just shown: draw what arrived while it was hidden
  useEffect(() => {
    if (open) layout();
  }, [open, layout]);

  useEffect(() => () => redoTimerRef.current && clearTimeout(redoTimerRef.current), []);

  // ----- sending my strokes / receiving the others' -----

  useEffect(() => {
    const sender = new StrokeSender((message) => sendDraw(message));
    senderRef.current = sender;
    return () => {
      sender.destroy();
      senderRef.current = null;
    };
  }, [sendDraw]);

  useEffect(
    () =>
      subscribeDraw((message) => {
        const result = applyDraw(storeRef.current, message);
        if (!result) return;
        const { stroke, points, done } = result;
        points.forEach((point) => {
          stroke.points.push(point);
          paintLatest(stroke, false);
        });
        if (done) {
          stroke.done = true;
          paintLatest(stroke, true);
        }
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [subscribeDraw]
  );

  // Phase 27: the drawing that existed before I joined (or the up-to-date board after my
  // connection came back). A message with reset: true replaces my whole board.
  useEffect(() => {
    if (!subscribeHistory) return undefined;
    return subscribeHistory((message) => {
      const store = storeRef.current;
      applyHistory(store, message);
      if (message.reset === true) resetHistory();
      // I am drawing right now: that stroke is not on the server yet, so keep it
      const mine = strokeRef.current;
      if (message.reset === true && mine && !store.strokes.includes(mine)) store.strokes.push(mine);
      paintAll();
    });
  }, [subscribeHistory, paintAll]);

  // Somebody else took back a stroke
  useEffect(() => {
    if (!subscribeUndo) return undefined;
    return subscribeUndo((message) => {
      if (message && removeRemoteStroke(storeRef.current, message.socketId, message.strokeId)) paintAll();
    });
  }, [subscribeUndo, paintAll]);

  // Somebody else cleared the board
  useEffect(
    () =>
      subscribeClear((message) => {
        clearStore(storeRef.current);
        resetHistory();
        if (strokeRef.current) storeRef.current.strokes.push(strokeRef.current); // I am mid-stroke: keep it
        paintAll();
        setNotice(`${(message && message.name) || 'Someone'} cleared the board`);
      }),
    [subscribeClear, paintAll]
  );

  // A message from the server about the turn ("Ali took over the board" ...)
  useEffect(() => {
    if (board.message) setNotice(board.message);
  }, [board.seq]); // eslint-disable-line react-hooks/exhaustive-deps

  // I lost the turn (the host took over, it timed out ...): my stroke ends here
  useEffect(() => {
    if (mine) return;
    finishStrokeRef.current();
    setConfirmClear(false);
  }, [mine]);

  // The notice disappears by itself; the "sure?" question too
  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(''), 3500);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!confirmClear) return undefined;
    const timer = setTimeout(() => setConfirmClear(false), 3500);
    return () => clearTimeout(timer);
  }, [confirmClear]);

  // ----- helpers for pointer events -----

  const localPoint = (event) => {
    const rect = canvasRef.current.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  const toBoard = (event) => {
    const p = localPoint(event);
    return screenToBoardClamped(p.x, p.y, viewRef.current, layoutRef.current);
  };

  // Screen-pixel size of the board right now (to ignore tiny movements)
  const boardPixels = () => ({
    width: layoutRef.current.bw * viewRef.current.zoom,
    height: layoutRef.current.bh * viewRef.current.zoom,
  });

  // The stroke is over (finger lifted). A stroke that is still waiting for a possible second
  // finger (a quick tap or a very short line) becomes real now.
  const finishStroke = () => {
    const stroke = strokeRef.current;
    if (!stroke) return;
    if (gateRef.current) gateRef.current.commit();
    paintLatest(stroke, true);
    if (senderRef.current) senderRef.current.end();
    undoRef.current.push(stroke);
    if (undoRef.current.length > 100) undoRef.current.shift();
    strokeRef.current = null;
    gateRef.current = null;
    drawPointerRef.current = null;
    syncCounts();
  };

  finishStrokeRef.current = finishStroke;

  // A second finger landed while the first stroke was still pending: it was the start of a
  // zoom gesture, so forget the stroke. Nothing was painted or sent yet.
  const discardPendingStroke = () => {
    const stroke = strokeRef.current;
    const gate = gateRef.current;
    if (!stroke || !gate || !gate.discard()) return false;
    const { strokes } = storeRef.current;
    const index = strokes.lastIndexOf(stroke);
    if (index >= 0) strokes.splice(index, 1);
    strokeRef.current = null;
    gateRef.current = null;
    drawPointerRef.current = null;
    return true;
  };

  const startGesture = () => {
    // a second finger means: zoom, not draw
    if (!discardPendingStroke()) finishStroke();
    lockRef.current = true;
    const [a, b] = Array.from(pointersRef.current.values());
    gestureRef.current = {
      initView: { ...viewRef.current },
      initMid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      initDist: Math.hypot(a.x - b.x, a.y - b.y),
    };
  };

  // ----- pointer events -----

  const onPointerDown = (e) => {
    const canvas = canvasRef.current;
    if (!canvas || !layoutRef.current.bw) return;
    canvas.setPointerCapture(e.pointerId); // keep receiving moves outside the canvas

    // Mouse: right or middle button drags the board around
    if (e.pointerType === 'mouse' && e.button !== 0) {
      const p = localPoint(e);
      panRef.current = { id: e.pointerId, x: p.x, y: p.y, view: { ...viewRef.current } };
      return;
    }

    pointersRef.current.set(e.pointerId, localPoint(e));
    if (pointersRef.current.size >= 2) {
      if (!gestureRef.current) startGesture();
      return;
    }
    if (lockRef.current || drawPointerRef.current !== null) return;
    if (!mineRef.current) return; // watching only: zoom and move work, drawing does not

    drawPointerRef.current = e.pointerId;
    const pen = penRef.current;
    const erasing = pen.tool === 'eraser';
    const stroke = {
      id: newStrokeId(),
      color: erasing ? ERASER_COLOR : safeColor(pen.color),
      size: erasing ? eraserSize(pen.size) : safeSize(pen.size),
      points: [toBoard(e)],
    };
    strokeRef.current = stroke;
    redoRef.current = []; // a new stroke ends the redo chain
    syncCounts();
    storeRef.current.strokes.push(stroke);
    trimStore(storeRef.current);

    // Mouse / pen: the stroke is visible and sent at once. Finger: it waits a split second
    // (StrokeGate) in case a second finger arrives, which would make this a zoom gesture.
    gateRef.current = new StrokeGate({
      deferred: e.pointerType === 'touch',
      onCommit: () => {
        paintWhole(stroke);
        if (senderRef.current) senderRef.current.begin(stroke);
      },
    });
  };

  const onPointerMove = (e) => {
    // Mouse drag-move
    const pan = panRef.current;
    if (pan && pan.id === e.pointerId) {
      const p = localPoint(e);
      const { view } = pan;
      viewRef.current = panBy(view, layoutRef.current, pan.x - p.x, pan.y - p.y);
      schedulePaint();
      return;
    }

    if (pointersRef.current.has(e.pointerId)) pointersRef.current.set(e.pointerId, localPoint(e));

    // Two fingers: zoom and move
    const gesture = gestureRef.current;
    if (gesture) {
      if (pointersRef.current.size >= 2) {
        const [a, b] = Array.from(pointersRef.current.values());
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        viewRef.current = pinchView(gesture.initView, layoutRef.current, gesture.initMid, mid, gesture.initDist, dist);
        schedulePaint();
      }
      return;
    }

    // One finger / mouse: draw
    const stroke = strokeRef.current;
    const gate = gateRef.current;
    if (!stroke || !gate || e.pointerId !== drawPointerRef.current) return;
    const { width, height } = boardPixels();
    // The browser can batch several positions into one event: use them all for smooth lines
    const events = e.nativeEvent.getCoalescedEvents ? e.nativeEvent.getCoalescedEvents() : [];
    (events.length ? events : [e.nativeEvent]).forEach((ev) => {
      const point = toBoard(ev);
      const last = stroke.points[stroke.points.length - 1];
      if (!movedEnough(last, point, width, height)) return;
      stroke.points.push(point);
      if (gate.committed) paintLatest(stroke, false); // pending: shown all at once when committed
    });
    if (gate.committed && senderRef.current) senderRef.current.touch();
  };

  const onPointerUp = (e) => {
    if (panRef.current && panRef.current.id === e.pointerId) {
      panRef.current = null;
      return;
    }
    pointersRef.current.delete(e.pointerId);

    if (gestureRef.current) {
      if (pointersRef.current.size < 2) gestureRef.current = null;
    } else if (strokeRef.current && e.pointerId === drawPointerRef.current) {
      const stroke = strokeRef.current;
      if (e.type === 'pointercancel' && discardPendingStroke()) {
        // the browser took the touch for itself (a system gesture): not a drawing
      } else {
        if (e.type === 'pointerup') {
          const { width, height } = boardPixels();
          const point = toBoard(e);
          if (movedEnough(stroke.points[stroke.points.length - 1], point, width, height)) {
            stroke.points.push(point);
            if (gateRef.current && gateRef.current.committed) paintLatest(stroke, false);
          }
        }
        finishStroke();
      }
    }
    if (pointersRef.current.size === 0) lockRef.current = false;
  };

  // Mouse wheel / trackpad: Ctrl + wheel (and trackpad pinch) zooms, plain wheel moves.
  // It must be a native listener: React's wheel handler cannot call preventDefault.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const onWheel = (e) => {
      e.preventDefault();
      if (!layoutRef.current.bw) return;
      const rect = canvas.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) {
        const factor = Math.exp(-e.deltaY * 0.01);
        setView(zoomAt(viewRef.current, layoutRef.current, e.clientX - rect.left, e.clientY - rect.top, factor));
      } else {
        setView(panBy(viewRef.current, layoutRef.current, e.deltaX, e.deltaY));
      }
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [setView]);

  // ----- toolbar -----

  const zoomButton = (factor) => {
    const { stageW, stageH } = layoutRef.current;
    setView(zoomAt(viewRef.current, layoutRef.current, stageW / 2, stageH / 2, factor));
  };

  const fitBoard = () => setView({ ...DEFAULT_VIEW });

  const undo = () => {
    if (!mineRef.current || strokeRef.current) return;
    const { strokes } = storeRef.current;
    while (undoRef.current.length > 0) {
      const stroke = undoRef.current.pop();
      const index = strokes.lastIndexOf(stroke);
      if (index < 0) continue; // it was cleared or dropped meanwhile
      strokes.splice(index, 1);
      redoRef.current.push(stroke);
      paintAll();
      if (sendUndo) sendUndo(stroke.id);
      break;
    }
    syncCounts();
  };

  const redo = () => {
    if (!mineRef.current || strokeRef.current) return;
    const stroke = redoRef.current.pop();
    if (!stroke) return syncCounts();
    storeRef.current.strokes.push(stroke);
    undoRef.current.push(stroke);
    paintWhole(stroke);
    syncCounts();
    // Send it again in small pieces, slowly enough for the server's rate limit
    let from = 0;
    const step = () => {
      redoTimerRef.current = null;
      const points = stroke.points.slice(from, from + 100);
      from += 100;
      const done = from >= stroke.points.length;
      sendDraw({ strokeId: stroke.id, color: stroke.color, size: stroke.size, points, done });
      if (!done) redoTimerRef.current = setTimeout(step, 15);
    };
    step();
    return undefined;
  };

  // Ctrl+Z / Ctrl+Y (Cmd on Mac), unless the person is typing somewhere
  const shortcutRef = useRef(null);
  shortcutRef.current = { undo, redo };
  useEffect(() => {
    const onKey = (e) => {
      if (!openRef.current || !(e.ctrlKey || e.metaKey)) return;
      const t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) shortcutRef.current.undo();
      else if (key === 'y' || (key === 'z' && e.shiftKey)) shortcutRef.current.redo();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Save the board as a sharp PNG (everybody can do this, also while watching)
  const exportPng = () => {
    const width = 1920;
    const height = Math.round(width / BOARD_ASPECT);
    const out = document.createElement('canvas');
    out.width = width;
    out.height = height;
    const ctx = out.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    storeRef.current.strokes.forEach((stroke) => drawStroke(ctx, stroke, width, height));
    out.toBlob((blob) => {
      if (!blob) return;
      const link = document.createElement('a');
      const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
      link.href = URL.createObjectURL(blob);
      link.download = `whiteboard-${stamp}.png`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 2000);
      setNotice('Board saved as a PNG picture');
    }, 'image/png');
  };

  const startDrawing = async () => {
    if (!claimBoard || claiming) return;
    setClaiming(true);
    const result = await claimBoard();
    setClaiming(false);
    if (!result.ok) setNotice(result.message || 'Could not take the board');
  };
  const stopDrawing = async () => {
    finishStroke();
    if (releaseBoard) await releaseBoard();
  };
  const takeOver = async () => {
    if (!claimBoard) return;
    const result = await claimBoard({ force: true });
    if (!result.ok) setNotice(result.message || 'Could not take over');
  };
  const closeBoard = () => {
    if (mineRef.current) stopDrawing(); // closing the board hands it back
    onClose();
  };

  // "Clear" wipes the board for EVERYBODY, so it asks once more before doing it
  const onClearClick = () => {
    if (!mineRef.current) return;
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setConfirmClear(false);
    finishStroke();
    clearStore(storeRef.current);
    resetHistory();
    paintAll();
    if (sendClear) sendClear();
  };

  return (
    <section className={`whiteboard ${open ? 'open' : ''}`} aria-label="Whiteboard">
      <div className="board-toolbar">
        <div className="board-title">
          <strong>Whiteboard</strong>
          <span className={`muted small-text board-hint ${notice ? 'notice' : ''}`}>
            {notice || (mine ? 'You are drawing' : 'Two fingers: zoom and move')}
          </span>
        </div>
        <div className="board-tools">
          <button className="secondary small-btn" onClick={() => zoomButton(1 / ZOOM_STEP)} aria-label="Zoom out">
            -
          </button>
          <button className="secondary small-btn" onClick={() => zoomButton(ZOOM_STEP)} aria-label="Zoom in">
            +
          </button>
          <button className="secondary small-btn" onClick={fitBoard}>
            Fit
          </button>
          <button className="secondary small-btn btn-anim" onClick={undo} disabled={!mine || counts.undo === 0} title="Undo (Ctrl+Z)">
            ↶ Undo
          </button>
          <button className="secondary small-btn btn-anim" onClick={redo} disabled={!mine || counts.redo === 0} title="Redo (Ctrl+Y)">
            Redo ↷
          </button>
          <button className="secondary small-btn btn-anim" onClick={exportPng} title="Download the board as a PNG picture">
            Save PNG
          </button>
          <button
            className={`small-btn ${confirmClear ? 'danger' : 'secondary'}`}
            onClick={onClearClick}
            disabled={!mine}
            title={mine ? 'Clears the board for everyone' : 'Only the person drawing can clear the board'}
          >
            {confirmClear ? 'Sure? Clear all' : 'Clear'}
          </button>
          <button className="secondary small-btn" onClick={closeBoard}>
            Close
          </button>
        </div>
      </div>

      <div className={`board-status ${mine ? 'mine' : someoneElse ? 'locked' : 'free'}`} role="status" aria-live="polite">
        <span className="status-dot" />
        <span className="status-text">
          {mine && 'You are drawing. Everyone else is watching.'}
          {someoneElse && `${board.ownerName || 'Someone'} is drawing. You are watching.`}
          {!mine && !someoneElse && (canClaim ? 'The board is free. Start drawing when you are ready.' : 'The host turned drawing off for participants.')}
        </span>
        <span className="status-actions">
          {mine && (
            <button className="small-btn secondary btn-anim" onClick={stopDrawing}>Stop drawing</button>
          )}
          {!mine && canClaim && (
            <button className="small-btn btn-anim" onClick={startDrawing} disabled={claiming}>
              {claiming ? 'Please wait...' : 'Start drawing'}
            </button>
          )}
          {someoneElse && isHost && (
            <>
              <button className="small-btn btn-anim" onClick={takeOver}>Take over</button>
              <button className="small-btn secondary btn-anim" onClick={() => releaseBoard && releaseBoard({ force: true })}>
                Stop {board.ownerName ? board.ownerName.split(' ')[0] : 'them'}
              </button>
            </>
          )}
          {isHost && setParticipantsCanDraw && (
            <button
              className="small-btn secondary btn-anim"
              onClick={() => setParticipantsCanDraw(!board.participantsCanDraw)}
              title="Choose whether participants (not only you) can draw"
              aria-pressed={board.participantsCanDraw}
            >
              Participants can draw: {board.participantsCanDraw ? 'On' : 'Off'}
            </button>
          )}
        </span>
      </div>

      <div className={`board-palette ${mine ? '' : 'locked'}`} role="toolbar" aria-label="Drawing tools" aria-disabled={!mine}>
        <button
          className={`tool-btn ${tool === 'pen' ? 'selected' : ''}`}
          onClick={() => setTool('pen')}
          disabled={!mine}
          aria-pressed={tool === 'pen'}
        >
          Pen
        </button>
        <button
          className={`tool-btn ${tool === 'eraser' ? 'selected' : ''}`}
          onClick={() => setTool('eraser')}
          disabled={!mine}
          aria-pressed={tool === 'eraser'}
        >
          Eraser
        </button>

        <span className="palette-sep" />

        {PEN_COLORS.map((c) => (
          <button
            key={c.value}
            className={`swatch ${tool === 'pen' && safeColor(color) === c.value ? 'selected' : ''}`}
            style={{ background: c.value }}
            disabled={!mine}
            onClick={() => {
              setColor(c.value);
              setTool('pen');
            }}
            aria-label={`Colour ${c.name}`}
            title={c.name}
          />
        ))}
        <input
          type="color"
          className="color-input"
          disabled={!mine}
          value={safeColor(color)}
          onChange={(e) => {
            setColor(e.target.value);
            setTool('pen');
          }}
          aria-label="Custom colour"
          title="Custom colour"
        />

        <span className="palette-sep" />

        {PEN_SIZES.map((n) => (
          <button
            key={n}
            className={`size-btn ${safeSize(size) === n ? 'selected' : ''}`}
            onClick={() => setSize(n)}
            disabled={!mine}
            aria-label={`Brush size ${n}`}
            title={`Size ${n}`}
          >
            <span
              className="size-dot"
              style={{
                width: `${Math.round(4 + n * 0.7)}px`,
                height: `${Math.round(4 + n * 0.7)}px`,
                background: tool === 'eraser' ? '#ffffff' : safeColor(color),
              }}
            />
          </button>
        ))}
      </div>
      <div className="board-stage" ref={stageRef}>
        <canvas
          ref={canvasRef}
          className={`board-canvas ${mine && tool === 'eraser' ? 'eraser' : ''} ${mine ? '' : 'view-only'}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onContextMenu={(e) => e.preventDefault()}
        />
      </div>
    </section>
  );
}
