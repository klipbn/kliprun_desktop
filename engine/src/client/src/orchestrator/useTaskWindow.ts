import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';

type Bounds = { left: number; top: number; width: number; height: number };
type Action = 'move' | 'resize';
const margin = 8;
const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

function fit(bounds: Bounds): Bounds {
  const width = clamp(bounds.width, 320, Math.max(1, window.innerWidth - 2 * margin));
  const height = clamp(bounds.height, 240, Math.max(1, window.innerHeight - 2 * margin));
  return {
    left: clamp(bounds.left, margin, window.innerWidth - margin - width),
    top: clamp(bounds.top, margin, window.innerHeight - margin - height),
    width, height,
  };
}

function adjust(bounds: Bounds, action: Action, dx: number, dy: number): Bounds {
  if (action === 'move') return fit({ ...bounds, left: bounds.left + dx, top: bounds.top + dy });
  return {
    ...bounds,
    width: clamp(bounds.width + dx, 320, window.innerWidth - margin - bounds.left),
    height: clamp(bounds.height + dy, 240, window.innerHeight - margin - bounds.top),
  };
}

export function useTaskWindow(dialog: RefObject<HTMLDialogElement | null>, open: boolean) {
  const [bounds, setBounds] = useState<Bounds | null>(null);
  const drag = useRef<{ id: number; action: Action; bounds: Bounds; x: number; y: number } | null>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const reflow = () => {
      drag.current = null;
      setBounds(previous => previous && fit(previous));
    };
    reflow();
    window.addEventListener('resize', reflow);
    return () => { drag.current = null; window.removeEventListener('resize', reflow); };
  }, [open]);

  function controls(action: Action) {
    return {
      onPointerDown(event: PointerEvent<HTMLElement>) {
        if (!event.isPrimary || event.button !== 0 || !dialog.current) return;
        if (action === 'move' && (event.target as Element).closest('button')) return;
        const start = fit(dialog.current.getBoundingClientRect());
        drag.current = { id: event.pointerId, action, bounds: start, x: event.clientX, y: event.clientY };
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
      },
      onPointerMove(event: PointerEvent<HTMLElement>) {
        const start = drag.current;
        if (start?.id !== event.pointerId || start.action !== action) return;
        setBounds(adjust(start.bounds, action, event.clientX - start.x, event.clientY - start.y));
      },
      onLostPointerCapture(event: PointerEvent<HTMLElement>) {
        if (drag.current?.id === event.pointerId) drag.current = null;
      },
      onKeyDown(event: KeyboardEvent<HTMLElement>) {
        if (event.target !== event.currentTarget || !dialog.current) return;
        const deltas: Record<string, [number, number]> = {
          ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16],
        };
        const delta = deltas[event.key];
        if (!delta) return;
        event.preventDefault();
        setBounds(adjust(fit(dialog.current.getBoundingClientRect()), action, ...delta));
      },
    };
  }

  return { bounds, move: controls('move'), resize: controls('resize') };
}
