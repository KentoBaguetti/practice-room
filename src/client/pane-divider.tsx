import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';

interface Props {
  orientation: 'vertical' | 'horizontal';
  label: string;
  controls: string;
  minimum: number;
  otherMinimum: number;
  onResize: (percent: number) => void;
}

export function PaneDivider({ orientation, label, controls, minimum, otherMinimum, onResize }: Props) {
  const divider = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointer: number; start: number; size: number } | null>(null);
  const [active, setActive] = useState(false);
  const [position, setPosition] = useState({ current: 50, min: 0, max: 100 });
  const horizontalMotion = orientation === 'vertical';

  function measure(handle: HTMLDivElement) {
    const pane = handle.previousElementSibling;
    const group = handle.parentElement;
    if (!pane || !group) return null;
    const size = horizontalMotion ? pane.getBoundingClientRect().width : pane.getBoundingClientRect().height;
    const total = horizontalMotion ? group.clientWidth : group.clientHeight;
    const gutter = horizontalMotion ? handle.offsetWidth : handle.offsetHeight;
    return { size, total, max: Math.max(minimum, total - gutter - otherMinimum) };
  }

  useEffect(() => {
    const handle = divider.current;
    if (!handle?.parentElement || !handle.previousElementSibling) return;
    const observer = new ResizeObserver(() => {
      const layout = measure(handle);
      if (!layout?.total) return;
      const percent = (size: number) => Math.round(100 * size / layout.total);
      setPosition({ current: percent(layout.size), min: percent(minimum), max: percent(layout.max) });
    });
    observer.observe(handle.parentElement);
    observer.observe(handle.previousElementSibling);
    return () => observer.disconnect();
  }, [orientation, minimum, otherMinimum]);

  function resize(handle: HTMLDivElement, size: number) {
    const layout = measure(handle);
    if (!layout?.total) return;
    const clamped = Math.max(minimum, Math.min(layout.max, size));
    onResize(100 * clamped / layout.total);
  }

  function start(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || drag.current) return;
    const layout = measure(event.currentTarget);
    if (!layout) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.focus({ preventScroll: true });
    handle.setPointerCapture(event.pointerId);
    drag.current = { pointer: event.pointerId, size: layout.size, start: horizontalMotion ? event.clientX : event.clientY };
    setActive(true);
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointer !== event.pointerId) return;
    const coordinate = horizontalMotion ? event.clientX : event.clientY;
    resize(event.currentTarget, drag.current.size + coordinate - drag.current.start);
  }

  function stop(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointer !== event.pointerId) return;
    drag.current = null;
    setActive(false);
  }

  function key(event: KeyboardEvent<HTMLDivElement>) {
    const layout = measure(event.currentTarget);
    if (!layout) return;
    const decrease = horizontalMotion ? 'ArrowLeft' : 'ArrowUp';
    const increase = horizontalMotion ? 'ArrowRight' : 'ArrowDown';
    let size = layout.size;
    if (event.key === decrease) size -= 24;
    else if (event.key === increase) size += 24;
    else if (event.key === 'Home') size = minimum;
    else if (event.key === 'End') size = layout.max;
    else return;
    event.preventDefault();
    resize(event.currentTarget, size);
  }

  return (
    <div ref={divider} className={'pane-divider pane-divider-' + orientation}
      role="separator" tabIndex={0} aria-label={label} aria-orientation={orientation} aria-controls={controls}
      aria-valuemin={position.min} aria-valuemax={position.max} aria-valuenow={position.current}
      data-active={active} title={label} onKeyDown={key}
      onPointerDown={start} onPointerMove={move} onPointerUp={stop}
      onPointerCancel={stop} onLostPointerCapture={stop} />
  );
}
