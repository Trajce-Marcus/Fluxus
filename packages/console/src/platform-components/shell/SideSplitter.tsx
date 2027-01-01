// The drag handle on the left edge of a right-hand panel: the DSL Editor's
// inspector and the Workflow viewer's details.

import { useRef, type PointerEvent as ReactPointerEvent } from 'react';

/** Measured from the right edge of the container, so it tracks the pointer
 *  whichever way the window is sized; clamped so the panel cannot be dragged
 *  shut, nor past the `keep` pixels left for what is beside it. `width` is null
 *  while nobody has dragged it. */
export function SideSplitter({ width, onDrag, keep = 260 }: { width: number | null; onDrag: (px: number) => void; keep?: number }) {
  const ref = useRef<HTMLDivElement | null>(null);

  function start(e: ReactPointerEvent<HTMLDivElement>) {
    const parent = ref.current?.parentElement;
    if (!parent) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const box = parent.getBoundingClientRect();
    const move = (ev: PointerEvent) => {
      onDrag(Math.max(220, Math.min(box.width - keep, box.right - ev.clientX)));
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
  }

  return <div ref={ref} className="side-splitter" onPointerDown={start} title={width === null ? undefined : `${Math.round(width)}px`} />;
}

// One pixel to see, seven to take hold of.
export const css = `
  .side-splitter { position: relative; flex-shrink: 0; width: 1px; background: #e2e8f0; cursor: col-resize; touch-action: none; z-index: 1; }
  .side-splitter::after { content: ''; position: absolute; inset: -3px; }
  .side-splitter:hover { background: #94a3b8; }
`;
