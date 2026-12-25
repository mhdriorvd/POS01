import { useCallback, useEffect, useRef } from 'react';
import type { MouseEvent, PointerEvent } from 'react';

export const LONG_PRESS_DELAY_MS = 500;
export const LONG_PRESS_MOVE_TOLERANCE_PX = 10;

export interface UseLongPressOptions {
  onLongPress: () => void;
  enabled?: boolean;
  delayMs?: number;
  moveTolerancePx?: number;
}

export interface LongPressHandlers {
  onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  onPointerMove: (event: PointerEvent<HTMLElement>) => void;
  onPointerUp: (event: PointerEvent<HTMLElement>) => void;
  onPointerCancel: (event: PointerEvent<HTMLElement>) => void;
  onPointerLeave: (event: PointerEvent<HTMLElement>) => void;
  onContextMenu: (event: MouseEvent<HTMLElement>) => void;
  onClickCapture: (event: MouseEvent<HTMLElement>) => void;
}

/**
 * Press and hold on an element. A primary-button press that stays within the tolerance for the
 * whole delay calls `onLongPress`, and the click the browser still sends on release is swallowed
 * so the element's own tap action does not also run. Releasing early, drifting too far, or the
 * browser taking the gesture over for scrolling (`pointercancel`) cancels the hold and leaves the
 * ordinary click alone. No pointer capture is taken: a finger that slides off the element is a
 * cancelled hold, not a long one.
 */
export function useLongPress({
  onLongPress,
  enabled = true,
  delayMs = LONG_PRESS_DELAY_MS,
  moveTolerancePx = LONG_PRESS_MOVE_TOLERANCE_PX,
}: UseLongPressOptions): LongPressHandlers {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const originRef = useRef({ x: 0, y: 0 });
  const consumedRef = useRef(false);
  const onLongPressRef = useRef(onLongPress);

  useEffect(() => {
    onLongPressRef.current = onLongPress;
  });

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  // Runs on unmount and when `enabled` changes, so a pending hold never fires on a card that
  // was removed or became unavailable (sold out) mid-press.
  useEffect(() => clearTimer, [enabled, clearTimer]);

  const onPointerDown = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      if (!enabled || event.button !== 0) return;
      clearTimer();
      // A hold whose click never came (the finger slid off the card) must not eat this tap.
      consumedRef.current = false;
      originRef.current = { x: event.clientX, y: event.clientY };
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        consumedRef.current = true;
        onLongPressRef.current();
      }, delayMs);
    },
    [enabled, delayMs, clearTimer],
  );

  const onPointerMove = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      if (!enabled || timerRef.current === null) return;
      const drift = Math.hypot(event.clientX - originRef.current.x, event.clientY - originRef.current.y);
      if (drift > moveTolerancePx) clearTimer();
    },
    [enabled, moveTolerancePx, clearTimer],
  );

  const onPointerEnd = useCallback(() => {
    if (!enabled) return;
    clearTimer();
  }, [enabled, clearTimer]);

  const onContextMenu = useCallback(
    (event: MouseEvent<HTMLElement>) => {
      if (enabled) event.preventDefault();
    },
    [enabled],
  );

  const onClickCapture = useCallback(
    (event: MouseEvent<HTMLElement>) => {
      if (!enabled || !consumedRef.current) return;
      consumedRef.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
    [enabled],
  );

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp: onPointerEnd,
    onPointerCancel: onPointerEnd,
    onPointerLeave: onPointerEnd,
    onContextMenu,
    onClickCapture,
  };
}
