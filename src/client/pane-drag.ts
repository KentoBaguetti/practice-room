const dragThreshold = 5;

export function paneDragIntent(delta: number, moved: boolean, collapsed: boolean) {
  if (!moved && Math.abs(delta) < dragThreshold) return 'click';
  if (collapsed && delta < dragThreshold) return 'blocked';
  return 'resize';
}
