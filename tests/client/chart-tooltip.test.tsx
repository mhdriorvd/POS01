import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { useChartTooltip } from '../../src/client/features/admin/chartTooltip';

function Harness({ text = 'Dine in: Rp60.000 (60%)' }: { text?: string }) {
  const { containerRef, tooltip, markProps } = useChartTooltip<HTMLDivElement>();
  return (
    <div ref={containerRef} data-testid="container" className="relative">
      <svg role="img" aria-label="Harness chart">
        <circle data-testid="mark" cx="10" cy="10" r="5" {...markProps(text)} />
      </svg>
      {tooltip}
    </div>
  );
}

function rect(left: number, top: number, width = 0, height = 0): DOMRect {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useChartTooltip', () => {
  it('makes the mark focusable and names it with the tooltip text', () => {
    render(<Harness />);

    const mark = screen.getByTestId('mark');
    expect(mark).toHaveAttribute('tabindex', '0');
    expect(mark).toHaveAttribute('aria-label', 'Dine in: Rp60.000 (60%)');
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('shows the tooltip while the mouse is over the mark and removes it when it leaves', () => {
    render(<Harness />);
    const mark = screen.getByTestId('mark');

    fireEvent.mouseEnter(mark);
    expect(screen.getByRole('tooltip')).toHaveTextContent('Dine in: Rp60.000 (60%)');

    fireEvent.mouseLeave(mark);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('shows the same tooltip when the mark is focused and removes it on blur', () => {
    render(<Harness />);
    const mark = screen.getByTestId('mark');

    fireEvent.focus(mark);
    expect(screen.getByRole('tooltip')).toHaveTextContent('Dine in: Rp60.000 (60%)');

    fireEvent.blur(mark);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('draws the tooltip inside the container, without catching the pointer', () => {
    render(<Harness />);

    fireEvent.mouseEnter(screen.getByTestId('mark'));
    const tooltip = screen.getByRole('tooltip');
    expect(screen.getByTestId('container')).toContainElement(tooltip);
    expect(tooltip).toHaveClass('absolute', 'pointer-events-none');
    // The tooltip is coloured through tokens only
    expect(tooltip.getAttribute('class')).not.toMatch(/#[0-9a-fA-F]{3,6}/);
  });

  it('puts the tooltip at the pointer, measured from the container, when the mouse enters', () => {
    render(<Harness />);
    vi.spyOn(screen.getByTestId('container'), 'getBoundingClientRect').mockReturnValue(
      rect(100, 50, 400, 200),
    );
    vi.spyOn(screen.getByTestId('container'), 'clientWidth', 'get').mockReturnValue(400);

    fireEvent.mouseEnter(screen.getByTestId('mark'), { clientX: 160, clientY: 90 });

    const tooltip = screen.getByRole('tooltip');
    expect(tooltip.style.left).toBe('60px');
    expect(tooltip.style.top).toBe('40px');
    // Pointer in the left half: the tooltip grows to the right
    expect(tooltip).not.toHaveClass('-translate-x-full');
  });

  it('grows the tooltip to the left in the right half so it stays inside the container', () => {
    render(<Harness />);
    vi.spyOn(screen.getByTestId('container'), 'getBoundingClientRect').mockReturnValue(
      rect(100, 50, 400, 200),
    );
    vi.spyOn(screen.getByTestId('container'), 'clientWidth', 'get').mockReturnValue(400);

    fireEvent.mouseEnter(screen.getByTestId('mark'), { clientX: 420, clientY: 90 });

    expect(screen.getByRole('tooltip')).toHaveClass('-translate-x-full');
  });

  it('puts the tooltip over the top centre of the mark when the mark is focused', () => {
    render(<Harness />);
    vi.spyOn(screen.getByTestId('container'), 'getBoundingClientRect').mockReturnValue(
      rect(100, 50, 400, 200),
    );
    vi.spyOn(screen.getByTestId('container'), 'clientWidth', 'get').mockReturnValue(400);
    vi.spyOn(screen.getByTestId('mark'), 'getBoundingClientRect').mockReturnValue(
      rect(200, 120, 20, 20),
    );

    fireEvent.focus(screen.getByTestId('mark'));

    const tooltip = screen.getByRole('tooltip');
    // 200 + 20 / 2 - 100 = 110 across, 120 - 50 = 70 down
    expect(tooltip.style.left).toBe('110px');
    expect(tooltip.style.top).toBe('70px');
  });

  it('keeps line breaks in the tooltip and reads them as sentences in the label', () => {
    render(<Harness text={'Cash\nThis period: Rp100\nPrevious: Rp80'} />);

    expect(screen.getByTestId('mark')).toHaveAttribute(
      'aria-label',
      'Cash. This period: Rp100. Previous: Rp80',
    );
    fireEvent.mouseEnter(screen.getByTestId('mark'));
    expect(screen.getByRole('tooltip')).toHaveClass('whitespace-pre-line');
    expect(screen.getByRole('tooltip').textContent).toBe('Cash\nThis period: Rp100\nPrevious: Rp80');
  });
});
