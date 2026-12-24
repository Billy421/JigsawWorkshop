export interface PopoverAnchorRect {
  left: number;
  right: number;
  bottom: number;
}

export function computeAnchoredPopoverPosition(
  anchorRect: PopoverAnchorRect,
  popoverWidth: number,
  viewportWidth: number,
  margin = 12,
  gap = 6
): { left: number; top: number } {
  const safeWidth = Math.max(0, popoverWidth);
  const idealLeft = anchorRect.right - safeWidth;
  const maxLeft = Math.max(margin, viewportWidth - safeWidth - margin);
  const clampedLeft = Math.min(Math.max(margin, idealLeft), maxLeft);
  return {
    left: Math.round(clampedLeft),
    top: Math.round(anchorRect.bottom + gap),
  };
}
