import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import {
  OptionsFooter,
  type OptionsFooterProps,
} from '../../src/client/components/ui/OptionsFooter';
import { expectNoBorderedControls } from './helpers/themeGuards';

function renderFooter(overrides: Partial<OptionsFooterProps> = {}) {
  const onQtyChange = vi.fn();
  const onSubmit = vi.fn();
  const utils = render(
    <OptionsFooter
      qty={1}
      onQtyChange={onQtyChange}
      label="Add to cart • Rp30.000"
      onSubmit={onSubmit}
      buttonVariant="primary"
      {...overrides}
    />,
  );
  return { ...utils, onQtyChange, onSubmit };
}

describe('OptionsFooter', () => {
  it('fills the width of its slot, so a right-aligned modal footer cannot shrink-wrap it', () => {
    const { container } = renderFooter();
    expect(container.firstElementChild).toHaveClass('w-full');
  });

  it('renders a quantity stepper and the submit button in one row', () => {
    renderFooter({ qty: 2 });
    const stepper = screen.getByRole('group', { name: 'Quantity' });
    for (const name of ['Decrease quantity', 'Increase quantity']) {
      const button = within(stepper).getByRole('button', { name });
      expect(button.className).toContain('min-h-[48px]');
      expect(button.className).toContain('min-w-[48px]');
    }
    expect(within(stepper).getByText('2')).toBeInTheDocument();
    const submit = screen.getByRole('button', { name: 'Add to cart • Rp30.000' });
    expect(submit.parentElement).toBe(stepper.parentElement);
  });

  it('disables decrease at 1 and steps up by one', () => {
    const { onQtyChange } = renderFooter({ qty: 1 });
    expect(screen.getByRole('button', { name: 'Decrease quantity' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Increase quantity' }));
    expect(onQtyChange).toHaveBeenCalledWith(2);
  });

  it('steps down by one above 1', () => {
    const { onQtyChange } = renderFooter({ qty: 3 });
    fireEvent.click(screen.getByRole('button', { name: 'Decrease quantity' }));
    expect(onQtyChange).toHaveBeenCalledWith(2);
  });

  it('disables increase at max, and has no limit without one', () => {
    const { unmount } = renderFooter({ qty: 999, max: 999 });
    expect(screen.getByRole('button', { name: 'Increase quantity' })).toBeDisabled();
    unmount();
    renderFooter({ qty: 999 });
    expect(screen.getByRole('button', { name: 'Increase quantity' })).toBeEnabled();
  });

  it('blocks submit while disabled', () => {
    const { onSubmit, unmount } = renderFooter({ disabled: true });
    fireEvent.click(screen.getByRole('button', { name: /Add to cart/ }));
    expect(onSubmit).not.toHaveBeenCalled();
    unmount();
    const enabled = renderFooter();
    fireEvent.click(screen.getByRole('button', { name: /Add to cart/ }));
    expect(enabled.onSubmit).toHaveBeenCalledTimes(1);
  });

  it('shows the alert above the row', () => {
    renderFooter({ alert: <div role="alert">Choose a milk</div> });
    const alert = screen.getByRole('alert');
    const stepper = screen.getByRole('group', { name: 'Quantity' });
    expect(alert.compareDocumentPosition(stepper) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('lets a long label wrap', () => {
    renderFooter({ label: 'Choose Americano (Temperature) first' });
    const submit = screen.getByRole('button', { name: 'Choose Americano (Temperature) first' });
    expect(submit.className).not.toContain('whitespace-nowrap');
    expect(submit.className).not.toContain('truncate');
  });

  it('has no bordered controls', () => {
    const { container } = renderFooter();
    expectNoBorderedControls(container);
  });
});
