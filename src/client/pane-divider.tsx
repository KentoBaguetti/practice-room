import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { paneDragIntent } from './pane-drag.ts';

interface Props {
  orientation: 'vertical' | 'horizontal';
  label: string;
  controls: string;
  paneSide?: 'before' | 'after';
  minimum: number;
  otherMinimum: number;
  collapsed: boolean;
  onToggle: () => void;
  onResize: (percent: number) => void;
}

interface Drag {
  pointer: number;
  start: number;
  size: number;
  moved: boolean;
  collapsed: boolean;
}

export function PaneDivider({
  orientation, label, controls, paneSide = 'before', minimum, otherMinimum, collapsed, onToggle, onResize,
}: Props) {
  const divider = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [active, setActive] = useState(false);
  const [position, setPosition] = useState({ current: 50, max: 100 });
  const horizontalMotion = orientation === 'vertical';
  const direction = paneSide === 'before' ? 1 : -1;

  function measure(handle: HTMLDivElement) {
    const pane = paneSide === 'before' ? handle.previousElementSibling : handle.nextElementSibling;
    const group = handle.parentElement;
    if (!pane || !group) return null;
    const bounds = pane.getBoundingClientRect();
    const size = horizontalMotion ? bounds.width : bounds.height;
    const total = horizontalMotion ? group.clientWidth : group.clientHeight;
    const gutter = horizontalMotion ? handle.offsetWidth : handle.offsetHeight;
    return { pane, group, size, total, max: Math.max(minimum, total - gutter - otherMinimum) };
  }

  useEffect(() => {
    const handle = divider.current;
    if (!handle) return;
    const initial = measure(handle);
    if (!initial) return;
    const observer = new ResizeObserver(() => {
      const layout = measure(handle);
      if (!layout?.total) return;
      const percent = (size: number) => Math.min(100, Math.round(100 * size / layout.total));
      setPosition({ current: percent(layout.size), max: percent(layout.max) });
    });
    observer.observe(initial.group);
    observer.observe(initial.pane);
    observer.observe(handle);
    return () => observer.disconnect();
  }, [orientation, paneSide, minimum, otherMinimum]);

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
    drag.current = {
      pointer: event.pointerId,
      size: collapsed ? 0 : layout.size,
      start: horizontalMotion ? event.clientX : event.clientY,
      moved: false,
      collapsed,
    };
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current;
    if (!gesture || gesture.pointer !== event.pointerId) return;
    const coordinate = horizontalMotion ? event.clientX : event.clientY;
    const delta = (coordinate - gesture.start) * direction;
    const intent = paneDragIntent(delta, gesture.moved, gesture.collapsed);
    if (intent === 'click') return;
    gesture.moved = true;
    if (intent === 'blocked') return;
    if (gesture.collapsed) {
      gesture.collapsed = false;
      onToggle();
    }
    setActive(true);
    resize(event.currentTarget, gesture.size + delta);
  }

  function stop(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current;
    if (!gesture || gesture.pointer !== event.pointerId) return;
    drag.current = null;
    setActive(false);
    if (event.type === 'pointerup' && !gesture.moved) onToggle();
  }

  function key(event: KeyboardEvent<HTMLDivElement>) {
    const layout = measure(event.currentTarget);
    if (!layout) return;
    const decrease = horizontalMotion ? 'ArrowLeft' : 'ArrowUp';
    const increase = horizontalMotion ? 'ArrowRight' : 'ArrowDown';
    if (event.key === 'Enter' || event.key === ' ' || event.key === 'Home') {
      event.preventDefault();
      if (!event.repeat && (event.key !== 'Home' || !collapsed)) onToggle();
      return;
    }

    let size = collapsed ? 0 : layout.size;
    if (event.key === decrease) size -= 24 * direction;
    else if (event.key === increase) size += 24 * direction;
    else if (event.key === 'End') size = layout.max;
    else return;
    event.preventDefault();
    if (collapsed) {
      if (size <= 0) return;
      onToggle();
    }
    resize(event.currentTarget, size);
  }

  const title = (collapsed ? 'Expand ' : 'Collapse ') + label;
  return (
    <div ref={divider} className={'pane-divider pane-divider-' + orientation}
      role="separator" tabIndex={0} aria-label={label} aria-orientation={orientation} aria-controls={controls}
      aria-valuemin={0} aria-valuemax={position.max} aria-valuenow={collapsed ? 0 : position.current}
      aria-valuetext={collapsed ? 'Collapsed' : position.current + '%'}
      data-active={active} data-collapsed={collapsed} title={title + ' · Drag to resize'} onKeyDown={key}
      onPointerDown={start} onPointerMove={move} onPointerUp={stop}
      onPointerCancel={stop} onLostPointerCapture={stop} />
  );
}
