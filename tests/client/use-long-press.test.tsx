import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LONG_PRESS_DELAY_MS,
  LONG_PRESS_MOVE_TOLERANCE_PX,
  useLongPress,
} from '../../src/client/features/pos/useLongPress';

interface HarnessProps {
  onLongPress: () => void;
  onClick: () => void;
  enabled?: boolean;
}

function Harness({ onLongPress, onClick, enabled }: HarnessProps) {
  const handlers = useLongPress({ onLongPress, enabled });
  return (
    <button type="button" {...handlers} onClick={onClick}>
      hold me
    </button>
  );
}

describe('useLongPress', () => {
  let onLongPress: ReturnType<typeof vi.fn<() => void>>;
  let onClick: ReturnType<typeof vi.fn<() => void>>;

  beforeEach(() => {
    vi.useFakeTimers();
    onLongPress = vi.fn<() => void>();
    onClick = vi.fn<() => void>();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const button = () => screen.getByRole('button', { name: 'hold me' });
  const press = (el: HTMLElement, x = 0, y = 0) =>
    fireEvent.pointerDown(el, { button: 0, clientX: x, clientY: y, pointerId: 1 });
  const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

  it('uses 500ms and 10px as the defaults', () => {
    expect(LONG_PRESS_DELAY_MS).toBe(500);
    expect(LONG_PRESS_MOVE_TOLERANCE_PX).toBe(10);
  });

  it('fires after 500ms and swallows the click that follows', () => {
    render(<Harness onLongPress={onLongPress} onClick={onClick} />);

    press(button());
    advance(499);
    expect(onLongPress).not.toHaveBeenCalled();
    advance(1);
    expect(onLongPress).toHaveBeenCalledTimes(1);

    fireEvent.pointerUp(button(), { button: 0, pointerId: 1 });
    fireEvent.click(button());
    expect(onClick).not.toHaveBeenCalled();
  });

  it('lets a release before 500ms through as a normal click', () => {
    render(<Harness onLongPress={onLongPress} onClick={onClick} />);

    press(button());
    advance(300);
    fireEvent.pointerUp(button(), { button: 0, pointerId: 1 });
    fireEvent.click(button());
    advance(1000);

    expect(onLongPress).not.toHaveBeenCalled();
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('cancels when the pointer moves more than 10px, not within 10px', () => {
    render(<Harness onLongPress={onLongPress} onClick={onClick} />);

    press(button(), 0, 0);
    advance(200);
    fireEvent.pointerMove(button(), { clientX: 11, clientY: 0, pointerId: 1 });
    advance(400);
    expect(onLongPress).not.toHaveBeenCalled();
    fireEvent.pointerUp(button(), { button: 0, pointerId: 1 });

    // A drift of exactly 10px (6 across, 8 down) is still a hold.
    press(button(), 0, 0);
    advance(200);
    fireEvent.pointerMove(button(), { clientX: 6, clientY: 8, pointerId: 1 });
    advance(300);
    expect(onLongPress).toHaveBeenCalledTimes(1);
  });

  it('measures the drift from where the press started, not from the origin', () => {
    render(<Harness onLongPress={onLongPress} onClick={onClick} />);

    press(button(), 300, 200);
    fireEvent.pointerMove(button(), { clientX: 305, clientY: 205, pointerId: 1 });
    advance(500);
    expect(onLongPress).toHaveBeenCalledTimes(1);
  });

  it('cancels on pointercancel (a scroll takeover) and on pointerleave', () => {
    render(<Harness onLongPress={onLongPress} onClick={onClick} />);

    press(button());
    advance(200);
    fireEvent.pointerCancel(button(), { pointerId: 1 });
    advance(1000);
    expect(onLongPress).not.toHaveBeenCalled();

    press(button());
    advance(200);
    fireEvent.pointerLeave(button(), { pointerId: 1 });
    advance(1000);
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it('lets the next tap through after a swallowed click', () => {
    render(<Harness onLongPress={onLongPress} onClick={onClick} />);

    press(button());
    advance(500);
    fireEvent.pointerUp(button(), { button: 0, pointerId: 1 });
    fireEvent.click(button());
    expect(onClick).not.toHaveBeenCalled();

    press(button());
    advance(100);
    fireEvent.pointerUp(button(), { button: 0, pointerId: 1 });
    fireEvent.click(button());
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onLongPress).toHaveBeenCalledTimes(1);
  });

  it('does not swallow a tap after a hold whose click never arrived', () => {
    render(<Harness onLongPress={onLongPress} onClick={onClick} />);

    // The hold fires, then the finger slides off the card and no click follows.
    press(button());
    advance(500);
    fireEvent.pointerLeave(button(), { pointerId: 1 });

    press(button());
    advance(100);
    fireEvent.pointerUp(button(), { button: 0, pointerId: 1 });
    fireEvent.click(button());
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('prevents the context menu while enabled', () => {
    render(<Harness onLongPress={onLongPress} onClick={onClick} />);

    expect(fireEvent.contextMenu(button())).toBe(false);
  });

  it('ignores non-primary buttons', () => {
    render(<Harness onLongPress={onLongPress} onClick={onClick} />);

    fireEvent.pointerDown(button(), { button: 2, clientX: 0, clientY: 0, pointerId: 1 });
    advance(1000);
    expect(onLongPress).not.toHaveBeenCalled();

    fireEvent.pointerDown(button(), { button: 1, clientX: 0, clientY: 0, pointerId: 1 });
    advance(1000);
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it('does nothing when disabled, and leaves the context menu and the click alone', () => {
    render(<Harness onLongPress={onLongPress} onClick={onClick} enabled={false} />);

    press(button());
    advance(1000);
    expect(onLongPress).not.toHaveBeenCalled();

    fireEvent.pointerUp(button(), { button: 0, pointerId: 1 });
    fireEvent.click(button());
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(fireEvent.contextMenu(button())).toBe(true);
  });

  it('stops a pending hold when it becomes disabled mid-press', () => {
    const { rerender } = render(<Harness onLongPress={onLongPress} onClick={onClick} />);

    press(button());
    advance(200);
    rerender(<Harness onLongPress={onLongPress} onClick={onClick} enabled={false} />);
    advance(1000);

    expect(onLongPress).not.toHaveBeenCalled();
  });

  it('clears the timer on unmount', () => {
    const { unmount } = render(<Harness onLongPress={onLongPress} onClick={onClick} />);

    press(button());
    advance(200);
    unmount();
    advance(1000);

    expect(onLongPress).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('calls the latest onLongPress, not the one from the first render', () => {
    const first = vi.fn<() => void>();
    const second = vi.fn<() => void>();
    const { rerender } = render(<Harness onLongPress={first} onClick={onClick} />);

    press(button());
    advance(200);
    rerender(<Harness onLongPress={second} onClick={onClick} />);
    advance(300);

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});
