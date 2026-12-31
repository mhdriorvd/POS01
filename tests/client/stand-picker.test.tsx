import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { StandPickerModal } from '../../src/client/features/pos/StandPickerModal';

// Owner request 2026-12-31: the cashier can type the stand number instead of scrolling.
describe('StandPickerModal typed stand number', () => {
  const renderPicker = (onSelect = vi.fn(), standCount = 30) => {
    render(
      <StandPickerModal
        open
        standCount={standCount}
        selectedStand={null}
        busyStands={new Set([12])}
        onSelect={onSelect}
        onClose={vi.fn()}
      />,
    );
    const dialog = screen.getByRole('dialog', { name: 'Choose stand number' });
    const input = within(dialog).getByRole('textbox', { name: 'Stand number' });
    const submit = within(dialog).getByRole('button', { name: 'Use' });
    return { dialog, input, submit, onSelect };
  };

  it('puts the cursor in the number field when it opens', () => {
    const { input } = renderPicker();
    expect(input).toHaveFocus();
  });

  it('picks the typed stand on Enter', () => {
    const { input, onSelect } = renderPicker(vi.fn(), 99);
    fireEvent.change(input, { target: { value: ' 80 ' } });
    fireEvent.submit(input.closest('form')!);
    expect(onSelect).toHaveBeenCalledWith(80);
  });

  it('picks a stand that is still on an open order, like its tile', () => {
    const { input, submit, onSelect } = renderPicker();
    fireEvent.change(input, { target: { value: '12' } });
    fireEvent.click(submit);
    expect(onSelect).toHaveBeenCalledWith(12);
  });

  it('says the stand does not exist when the number is past the outlet count', () => {
    const { input, submit, onSelect } = renderPicker();
    fireEvent.change(input, { target: { value: '45' } });
    fireEvent.click(submit);
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(
      "Stand 45 doesn't exist. This outlet has stands 1 to 30.",
    );
    expect(input).toHaveAttribute('aria-invalid', 'true');
  });

  it.each(['', '0', 'abc', '2.5', '-3'])('rejects %j without picking', (value) => {
    const { input, submit, onSelect } = renderPicker();
    fireEvent.change(input, { target: { value } });
    fireEvent.click(submit);
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  it('clears the error once the cashier types again', () => {
    const { input, submit } = renderPicker();
    fireEvent.change(input, { target: { value: '45' } });
    fireEvent.click(submit);
    fireEvent.change(input, { target: { value: '4' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('is tall enough for five full rows of tiles, so no row is clipped', () => {
    const { dialog } = renderPicker();
    const grid = within(dialog).getByRole('button', { name: 'Stand 1' }).parentElement as HTMLElement;
    // jsdom does not lay out, so check the arithmetic the class stands for: 5 tiles of 56px
    // + 4 gaps of 8px + the grid's 2px padding top and bottom (border-box) = 316px.
    expect(grid.className).toContain('p-0.5');
    expect(grid.className).toContain('gap-2');
    expect(grid.className).toContain(`max-h-[${5 * 56 + 4 * 8 + 2 * 2}px]`);
  });

  it('starts empty every time the picker opens', () => {
    const props = {
      standCount: 30,
      selectedStand: null,
      busyStands: new Set<number>(),
      onSelect: vi.fn(),
      onClose: vi.fn(),
    };
    const { rerender } = render(<StandPickerModal open {...props} />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Stand number' }), {
      target: { value: '7' },
    });
    rerender(<StandPickerModal open={false} {...props} />);
    rerender(<StandPickerModal open {...props} />);
    expect(screen.getByRole('textbox', { name: 'Stand number' })).toHaveValue('');
  });
});
