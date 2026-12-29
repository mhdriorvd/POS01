import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import {
  OptionGroup,
  formatPriceDelta,
  optionGroupHint,
  toOptionItems,
  type OptionGroupProps,
  type OptionItem,
} from '../../src/client/components/ui/OptionGroup';
import { expectNoBorderedControls } from './helpers/themeGuards';

function item(id: string, name: string, priceDeltaRp = 0, unavailable = false): OptionItem {
  return { id, name, priceDeltaRp, unavailable };
}

function renderGroup(overrides: Partial<OptionGroupProps> = {}) {
  const onToggle = vi.fn();
  const props: OptionGroupProps = {
    name: 'Milk',
    isRequired: true,
    isMultiSelect: false,
    options: [item('dairy', 'Dairy milk'), item('oat', 'Oat milk', 8000)],
    selectedIds: ['dairy'],
    onToggle,
    ...overrides,
  };
  const utils = render(<OptionGroup {...props} />);
  return { ...utils, onToggle, props };
}

describe('OptionGroup helpers', () => {
  it('optionGroupHint returns the four hints', () => {
    expect(optionGroupHint(true, false)).toBe('Select 1');
    expect(optionGroupHint(false, false)).toBe('Optional · Select 1');
    expect(optionGroupHint(true, true)).toBe('Choose at least 1');
    expect(optionGroupHint(false, true)).toBe('Optional · Choose any');
  });

  it('formatPriceDelta signs the amount and drops zero', () => {
    expect(formatPriceDelta(6000)).toBe('+Rp6.000');
    expect(formatPriceDelta(-2000)).toBe('-Rp2.000');
    expect(formatPriceDelta(0)).toBeNull();
  });

  it('toOptionItems drops inactive, sorts, and marks unavailable', () => {
    const variants = [
      { id: 'B', name: 'B', priceDeltaRp: 0, sortOrder: 2, isAvailable: true, isActive: true },
      { id: 'A', name: 'A', priceDeltaRp: 0, sortOrder: 1, isAvailable: true },
      { id: 'C', name: 'C', priceDeltaRp: 0, sortOrder: 0, isAvailable: true, isActive: false },
      { id: 'D', name: 'D', priceDeltaRp: 0, sortOrder: 3, isAvailable: false },
      { id: 'E', name: 'E', priceDeltaRp: 0, sortOrder: 4, isAvailable: true },
    ];
    const items = toOptionItems(variants, new Set(['E']));
    expect(items.map((o) => o.id)).toEqual(['A', 'B', 'D', 'E']);
    expect(items.map((o) => o.unavailable)).toEqual([false, false, true, true]);
  });
});

describe('OptionGroup choose-one', () => {
  it('required choose-one renders radio tiles without prices', () => {
    renderGroup();
    const group = screen.getByRole('radiogroup', { name: 'Milk' });
    expect(group).toHaveAccessibleDescription('Select 1');
    const radios = within(group).getAllByRole('radio');
    expect(radios).toHaveLength(2);
    for (const radio of radios) {
      expect(radio.className).toContain('min-h-[48px]');
      expect(radio.className).toContain('w-full');
      expect(radio.className).toContain('border-2');
    }
    expect(screen.queryByText(/Rp/)).toBeNull();

    const dairy = screen.getByRole('radio', { name: 'Dairy milk' });
    expect(dairy).toHaveAttribute('aria-checked', 'true');
    expect(dairy).toHaveAttribute('tabindex', '0');
    expect(dairy.className).toContain('border-[var(--color-ink)]');
    expect(dairy.className).toContain('bg-[var(--color-surface-active)]');
    expect(dairy.className).toContain('font-bold');

    const oat = screen.getByRole('radio', { name: 'Oat milk' });
    expect(oat).toHaveAttribute('aria-checked', 'false');
    expect(oat).toHaveAttribute('tabindex', '-1');
    expect(oat.className).toContain('border-transparent');
    expect(oat.className).toContain('bg-[var(--color-surface-subtle)]');
  });

  it('arrow keys move and pick, skipping sold out and wrapping', () => {
    const options = [item('first', 'First'), item('second', 'Second', 0, true), item('third', 'Third')];
    const { onToggle, rerender, props } = renderGroup({ options, selectedIds: ['first'] });
    const first = screen.getByRole('radio', { name: 'First' });
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    expect(onToggle).toHaveBeenLastCalledWith('third');

    rerender(<OptionGroup {...props} selectedIds={['third']} />);
    const third = screen.getByRole('radio', { name: 'Third' });
    expect(third).toHaveAttribute('tabindex', '0');
    fireEvent.keyDown(third, { key: 'ArrowDown' });
    expect(onToggle).toHaveBeenLastCalledWith('first');
  });

  it('optional choose-one uses aria-pressed buttons', () => {
    const { onToggle } = renderGroup({
      name: 'Sweetness',
      isRequired: false,
      options: [item('normal', 'Normal'), item('less', 'Less sweet')],
      selectedIds: ['less'],
    });
    const group = screen.getByRole('group', { name: 'Sweetness' });
    expect(group).toHaveAccessibleDescription('Optional · Select 1');
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    const less = within(group).getByRole('button', { name: 'Less sweet' });
    expect(less).toHaveAttribute('aria-pressed', 'true');
    expect(within(group).getByRole('button', { name: 'Normal' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(less);
    expect(onToggle).toHaveBeenCalledWith('less');
  });

  it('row layout puts the tiles side by side in one row, centred, without a check', () => {
    const options = Array.from({ length: 3 }, (_, i) => item(`o${i}`, `Option ${i}`));
    renderGroup({ options, selectedIds: ['o1'], layout: 'row' });
    const tiles = screen.getByRole('radiogroup', { name: 'Milk' });
    expect(tiles.className).toContain('grid-cols-3');
    expect(tiles.className).not.toContain('flex-col');
    const picked = screen.getByRole('radio', { name: 'Option 1' });
    expect(picked.className).toContain('text-center');
    expect(picked.className).toContain('border-[var(--color-ink)]');
    expect(picked.querySelector('svg')).toBeNull();
  });

  it('stacks the tiles vertically, one per row, with no grid columns', () => {
    const options = Array.from({ length: 5 }, (_, i) => item(`o${i}`, `Option ${i}`));
    renderGroup({ options, selectedIds: ['o1'] });
    const tiles = screen.getByRole('radiogroup', { name: 'Milk' });
    expect(tiles.className).toContain('flex-col');
    expect(tiles.className).not.toMatch(/grid-cols/);
    // Only the picked tile shows the check mark.
    expect(screen.getByRole('radio', { name: 'Option 1' }).querySelector('svg')).not.toBeNull();
    expect(screen.getByRole('radio', { name: 'Option 0' }).querySelector('svg')).toBeNull();
  });
});

describe('OptionGroup choose-many', () => {
  const addOns = [item('shot', 'Extra shot', 6000), item('ice', 'Less ice'), item('disc', 'Discount', -2000)];

  it('renders checklist rows with deltas', () => {
    const { onToggle } = renderGroup({
      name: 'Add-ons',
      isRequired: false,
      isMultiSelect: true,
      options: addOns,
      selectedIds: ['shot'],
    });
    fireEvent.click(screen.getByRole('button', { name: /^Add-ons/ }));
    const group = screen.getByRole('group', { name: 'Add-ons' });
    expect(group).toHaveAccessibleDescription('Optional · Choose any');
    const rows = within(group).getAllByRole('checkbox');
    expect(rows).toHaveLength(3);
    for (const row of rows) expect(row.className).toContain('min-h-[52px]');

    const shot = within(group).getByRole('checkbox', { name: /Extra shot/ });
    expect(shot).toHaveAttribute('aria-checked', 'true');
    expect(within(shot).getByText('+Rp6.000')).toBeInTheDocument();
    expect(within(shot).getByText('Extra shot').className).toContain('font-bold');

    const ice = within(group).getByRole('checkbox', { name: /Less ice/ });
    expect(ice).toHaveAttribute('aria-checked', 'false');
    expect(within(ice).queryByText(/Rp/)).toBeNull();
    expect(within(group).getByRole('checkbox', { name: /Discount/ })).toHaveTextContent('-Rp2.000');

    fireEvent.click(ice);
    expect(onToggle).toHaveBeenCalledWith('ice');
  });

  it('required choose-many shows its hint and starts open', () => {
    renderGroup({ name: 'Add-ons', isMultiSelect: true, options: addOns, selectedIds: [] });
    expect(screen.getByRole('button', { name: /^Add-ons/ })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('group', { name: 'Add-ons' })).toHaveAccessibleDescription(
      'Choose at least 1',
    );
  });

  it('an optional group with no pick starts folded and its header opens and closes it', () => {
    renderGroup({
      name: 'Syrup',
      isRequired: false,
      isMultiSelect: true,
      options: addOns,
      selectedIds: [],
    });
    const header = screen.getByRole('button', { name: /^Syrup/ });
    expect(header).toHaveAttribute('aria-expanded', 'false');
    expect(header.className).toContain('min-h-[48px]');
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    const list = document.getElementById(header.getAttribute('aria-controls') ?? '');
    expect(list).not.toBeNull();
    expect(list).not.toBeVisible();

    fireEvent.click(header);
    expect(header).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getAllByRole('checkbox')).toHaveLength(3);
    fireEvent.click(header);
    expect(header).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('the dropdown box shows the picks, or None, and starts closed when something is picked', () => {
    const { rerender, props } = renderGroup({
      name: 'Syrup',
      isRequired: false,
      isMultiSelect: true,
      options: addOns,
      selectedIds: ['shot', 'ice'],
    });
    const box = screen.getByRole('button', { name: 'Syrup Extra shot, Less ice' });
    expect(box).toHaveAttribute('aria-expanded', 'false');
    expect(box).toHaveAccessibleDescription('Optional · Choose any');
    expect(box.className).toContain('bg-[var(--color-surface-subtle)]');
    rerender(<OptionGroup {...props} selectedIds={[]} />);
    expect(screen.getByRole('button', { name: 'Syrup None' })).toBe(box);
  });

  it('a required group with a pick also starts closed', () => {
    renderGroup({ name: 'Add-ons', isMultiSelect: true, options: addOns, selectedIds: ['shot'] });
    expect(screen.getByRole('button', { name: /^Add-ons/ })).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('OptionGroup sold out and theme', () => {
  it('sold out options are disabled and labelled in both layouts', () => {
    const { unmount } = renderGroup({
      options: [item('dairy', 'Dairy milk'), item('oat', 'Oat milk', 8000, true)],
      selectedIds: ['oat'],
    });
    const oat = screen.getByRole('radio', { name: /Oat milk/ });
    expect(oat).toBeDisabled();
    expect(oat).toHaveAttribute('aria-checked', 'false');
    expect(within(oat).getByText('Sold out')).toBeInTheDocument();
    unmount();

    renderGroup({
      name: 'Add-ons',
      isRequired: false,
      isMultiSelect: true,
      options: [item('shot', 'Extra shot', 6000, true)],
      selectedIds: ['shot'],
    });
    // A sold-out pick does not count: the box says None.
    fireEvent.click(screen.getByRole('button', { name: 'Add-ons None' }));
    const shot = screen.getByRole('checkbox', { name: /Extra shot/ });
    expect(shot).toBeDisabled();
    expect(shot).toHaveAttribute('aria-checked', 'false');
    expect(within(shot).getByText('Sold out')).toBeInTheDocument();
    expect(within(shot).queryByText(/Rp/)).toBeNull();
  });

  it('all sold out required group has no tab stop', () => {
    renderGroup({
      options: [item('a', 'A', 0, true), item('b', 'B', 0, true)],
      selectedIds: [],
    });
    const radios = screen.getAllByRole('radio');
    for (const radio of radios) {
      expect(radio).toBeDisabled();
      expect(radio).not.toHaveAttribute('tabindex', '0');
    }
  });

  it('has no bordered controls in any layout', () => {
    const { container, unmount } = renderGroup();
    expectNoBorderedControls(container);
    unmount();
    const optional = renderGroup({ isRequired: false });
    expectNoBorderedControls(optional.container);
    optional.unmount();
    const many = renderGroup({ isMultiSelect: true, selectedIds: ['oat'] });
    expectNoBorderedControls(many.container);
  });
});
