import { useRef, useState, type FocusEvent, type MouseEvent, type ReactNode, type RefObject } from 'react';

interface TooltipState {
  text: string;
  /** Where the tooltip points at, in px from the top left of the container. */
  x: number;
  y: number;
  /** True in the right half of the container, where the tooltip grows to the left to stay inside. */
  growLeft: boolean;
}

export interface ChartMarkProps {
  tabIndex: 0;
  'aria-label': string;
  onMouseEnter: (event: MouseEvent<Element>) => void;
  onMouseLeave: () => void;
  onFocus: (event: FocusEvent<Element>) => void;
  onBlur: () => void;
}

export interface ChartTooltip<T extends HTMLElement> {
  /** Goes on the positioned box around the chart; the tooltip is drawn inside it. */
  containerRef: RefObject<T | null>;
  /** Render this inside the container, after the chart. `null` while nothing is hovered or focused. */
  tooltip: ReactNode;
  /** Spread onto a mark (a bar, a slice, a row) to make it focusable and give it a tooltip with `text`. */
  markProps: (text: string) => ChartMarkProps;
}

/**
 * Hover and focus tooltips for the marks of a hand-drawn chart. The tooltip text may hold line
 * breaks; the mark's label reads them as sentences. The tooltip sits in the container, not the
 * scrolling chart box, so the box does not clip it.
 */
export function useChartTooltip<T extends HTMLElement>(): ChartTooltip<T> {
  const containerRef = useRef<T>(null);
  const [state, setState] = useState<TooltipState | null>(null);

  const showAt = (text: string, clientX: number, clientY: number) => {
    const container = containerRef.current;
    const box = container?.getBoundingClientRect();
    const x = clientX - (box?.left ?? 0);
    const y = clientY - (box?.top ?? 0);
    setState({ text, x, y, growLeft: x > (container?.clientWidth ?? 0) / 2 });
  };
  const hide = () => setState(null);

  const markProps = (text: string): ChartMarkProps => ({
    tabIndex: 0,
    'aria-label': text.replace(/\s*\n\s*/g, '. '),
    // The pointer: the tooltip points at where it entered
    onMouseEnter: (event) => showAt(text, event.clientX, event.clientY),
    onMouseLeave: hide,
    // The keyboard: there is no pointer, so the tooltip points at the top centre of the mark
    onFocus: (event) => {
      const mark = event.currentTarget.getBoundingClientRect();
      showAt(text, mark.left + mark.width / 2, mark.top);
    },
    onBlur: hide,
  });

  const tooltip = state ? (
    <div
      role="tooltip"
      className={`pointer-events-none absolute z-10 -mt-3 w-max max-w-[16rem] -translate-y-full whitespace-pre-line rounded-[var(--radius-sm)] bg-[var(--color-text-primary)] px-3 py-2 text-meta font-semibold text-[var(--color-surface)] tabular-nums shadow-[var(--shadow-modal)] ${state.growLeft ? '-translate-x-full' : ''}`}
      style={{ left: state.x, top: state.y }}
    >
      {state.text}
    </div>
  ) : null;

  return { containerRef, tooltip, markProps };
}
