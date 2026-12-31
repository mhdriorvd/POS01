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
  it('optionGroupHint drops Select 1 and keeps the other hints', () => {
    expect(optionGroupHint(true, false)).toBeNull();
    expect(optionGroupHint(false, false)).toBe('Optional');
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

  it('toOptionItems gives Iced, Hot and the Size options a cup picture, and nothing else', () => {
    const variant = (id: string, presetKey: string | null, sortOrder: number) => ({
      id, name: id, priceDeltaRp: 0, sortOrder, isAvailable: true, presetKey: presetKey as never,
    });
    const items = toOptionItems(
      [
        variant('iced', 'ICED', 0), variant('hot', 'HOT', 1), variant('reg', 'REGULAR', 2),
        variant('lg', 'LARGE', 3), variant('jb', 'JUMBO', 4), variant('less', 'LESS', 5), variant('oat', null, 6),
      ],
      new Set(),
    );
    expect(items.map((o) => o.icon)).toEqual(['ICED', 'HOT', 'REGULAR', 'LARGE', 'JUMBO', undefined, undefined]);
  });
});

describe('OptionGroup cup pictures', () => {
  it('draws the cup above the name in a row and beside it in a column, hidden from screen readers', () => {
    const options: OptionItem[] = [
      { ...item('iced', 'Iced'), icon: 'ICED' },
      { ...item('hot', 'Hot'), icon: 'HOT' },
    ];
    const { unmount } = renderGroup({ name: 'Temperature', options, selectedIds: ['iced'], layout: 'row' });
    for (const [name, kind] of [['Iced', 'ICED'], ['Hot', 'HOT']] as const) {
      const radio = screen.getByRole('radio', { name });
      const icon = radio.querySelector(`svg[data-option-icon="${kind}"]`);
      expect(icon).toHaveAttribute('aria-hidden', 'true');
      expect(icon).toHaveAttribute('width', '32');
      expect(radio.firstElementChild).toBe(icon);
    }
    unmount();

    renderGroup({ name: 'Temperature', options, selectedIds: ['iced'] });
    expect(screen.getByRole('radio', { name: 'Hot' }).querySelector('svg[data-option-icon="HOT"]')).toHaveAttribute('width', '28');
  });

  it('draws no picture on an option without one', () => {
    renderGroup({ layout: 'row' });
    expect(screen.getByRole('radio', { name: 'Dairy milk' }).querySelector('[data-option-icon]')).toBeNull();
  });
});

describe('OptionGroup choose-one', () => {
  it('required choose-one renders borderless radio segments without prices', () => {
    renderGroup();
    const group = screen.getByRole('radiogroup', { name: 'Milk' });
    expect(group).not.toHaveAttribute('aria-describedby');
    expect(screen.queryByText('Select 1')).toBeNull();
    const radios = within(group).getAllByRole('radio');
    expect(radios).toHaveLength(2);
    for (const radio of radios) {
      expect(radio.className).toContain('min-h-[48px]');
      expect(radio.className).toContain('w-full');
    }
    expectNoBorderedControls(group);
    expect(screen.queryByText(/Rp/)).toBeNull();

    const dairy = screen.getByRole('radio', { name: 'Dairy milk' });
    expect(dairy).toHaveAttribute('aria-checked', 'true');
    expect(dairy).toHaveAttribute('tabindex', '0');
    expect(dairy.className).toContain('bg-[var(--color-ink)]');
    expect(dairy.className).toContain('text-[var(--color-on-ink)]');
    expect(dairy.className).toContain('font-bold');

    const oat = screen.getByRole('radio', { name: 'Oat milk' });
    expect(oat).toHaveAttribute('aria-checked', 'false');
    expect(oat).toHaveAttribute('tabindex', '-1');
    expect(oat.className).toContain('bg-transparent');
    expect(oat.className).toContain('font-semibold');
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
    expect(group).toHaveAccessibleDescription('Optional');
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    const less = within(group).getByRole('button', { name: 'Less sweet' });
    expect(less).toHaveAttribute('aria-pressed', 'true');
    expect(within(group).getByRole('button', { name: 'Normal' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(less);
    expect(onToggle).toHaveBeenCalledWith('less');
  });

  it('row layout is a segmented track: one row, 14px in 56px segments, the pick filled brown, without a check', () => {
    const options = Array.from({ length: 3 }, (_, i) => item(`o${i}`, `Option ${i}`));
    renderGroup({ options, selectedIds: ['o1'], layout: 'row' });
    const track = screen.getByRole('radiogroup', { name: 'Milk' });
    // The group name (16px) is 2px bigger than its options (14px), not the same size.
    const label = screen.getByText('Milk');
    expect(label.className).toContain('text-lead');
    expect(track.className).toContain('grid-flow-col');
    expect(track.className).toContain('auto-cols-fr');
    expect(track.className).toContain('bg-[var(--color-surface-subtle)]');
    expect(track.className).not.toContain('flex-col');
    expect(track.style.width).toBe('');
    const picked = screen.getByRole('radio', { name: 'Option 1' });
    expect(picked.className).toContain('text-center');
    expect(picked.className).toContain('text-body');
    expect(picked.className).not.toContain('text-lead');
    expect(picked.className).toContain('min-h-[56px]');
    expect(picked.className).toContain('bg-[var(--color-ink)]');
    expect(picked.className).toContain('text-[var(--color-on-ink)]');
    expect(screen.getByRole('radio', { name: 'Option 0' }).className).toContain('bg-transparent');
    expect(picked.querySelector('svg')).toBeNull();
  });

  it('keeps segments the same width when a row has only two options', () => {
    renderGroup({ options: [item('a', 'Iced'), item('b', 'Hot')], selectedIds: ['a'], layout: 'row' });
    const track = screen.getByRole('radiogroup', { name: 'Milk' });
    // calc(2 / 3 * 100% + 2px): two thirds of the column plus the gap a third segment would take.
    expect(track.style.width).toBe('calc(66.6667% + 2px)');
  });

  it('stacks the tiles vertically, one per row, with no grid columns', () => {
    const options = Array.from({ length: 5 }, (_, i) => item(`o${i}`, `Option ${i}`));
    renderGroup({ options, selectedIds: ['o1'] });
    const tiles = screen.getByRole('radiogroup', { name: 'Milk' });
    // The QR menu (column layout) keeps 16px for the group name and the options.
    expect(screen.getByText('Milk').className).toContain('text-lead');
    expect(screen.getByRole('radio', { name: 'Option 0' }).className).toContain('text-lead');
    expect(tiles.className).toContain('flex-col');
    expect(tiles.className).not.toMatch(/grid-cols/);
    // Only the picked tile shows the check mark.
    expect(screen.getByRole('radio', { name: 'Option 1' }).querySelector('svg')).not.toBeNull();
    expect(screen.getByRole('radio', { name: 'Option 0' }).querySelector('svg')).toBeNull();
  });
});

describe('OptionGroup percent labels and dropdowns', () => {
  it('shows Ice and Sugar options as 100%, 50%, 0% with a small Normal, Less, None caption', () => {
    const variants = [
      { id: 'n', name: 'Ice 100%', presetKey: 'NORMAL' as const, priceDeltaRp: 0, sortOrder: 1, isAvailable: true },
      { id: 'l', name: 'Ice 50%', presetKey: 'LESS' as const, priceDeltaRp: 0, sortOrder: 2, isAvailable: true },
      { id: 'z', name: 'Ice 0%', presetKey: 'NONE' as const, priceDeltaRp: 0, sortOrder: 3, isAvailable: true },
    ];
    const options = toOptionItems(variants, new Set(), new Set(), 'ICE_LEVEL');
    expect(options.map((o) => [o.label, o.caption])).toEqual([
      ['100%', 'Normal'],
      ['50%', 'Less'],
      ['0%', 'None'],
    ]);
    // Other groups keep their names and get no caption.
    const plain = toOptionItems(
      [{ id: 'iced', name: 'Iced', presetKey: 'ICED' as const, priceDeltaRp: 0, sortOrder: 1, isAvailable: true }],
      new Set(),
      new Set(),
      'TEMPERATURE',
    );
    expect(plain.map((o) => [o.label, o.caption])).toEqual([['Iced', undefined]]);

    renderGroup({ name: 'Ice level', options, selectedIds: ['l'], layout: 'row' });
    const less = screen.getByRole('radio', { name: '50% Less' });
    expect(less).toHaveAttribute('aria-checked', 'true');
    const caption = within(less).getByText('Less');
    expect(caption.className).toContain('text-caption');
    expect(within(less).getByText('50%')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: '0% None' })).toHaveAttribute('aria-checked', 'false');
  });

  it('turns a choose-one group into a dropdown: a box with the pick, a list cheapest first with prices, closing on a pick', () => {
    const options = [item('oatside', 'Oatside', 5000), item('milk', 'Milk'), item('evap', 'Evaporated', 3000)];
    const { onToggle } = renderGroup({ name: 'Milk', options, selectedIds: ['milk'], dropdown: true, layout: 'row' });
    const box = screen.getByRole('button', { name: 'Milk Milk', expanded: false });
    expect(box.className).toContain('text-body');
    expect(screen.queryByRole('radiogroup')).toBeNull();

    fireEvent.click(box);
    expect(box).toHaveAttribute('aria-expanded', 'true');
    const list = screen.getByRole('radiogroup', { name: 'Milk' });
    expect(within(list).getAllByRole('radio').map((row) => row.textContent)).toEqual([
      'Milk',
      'Evaporated+Rp3.000',
      'Oatside+Rp5.000',
    ]);
    fireEvent.click(within(list).getByRole('radio', { name: /Oatside/ }));
    expect(onToggle).toHaveBeenCalledWith('oatside');
    expect(box).toHaveAttribute('aria-expanded', 'false');

    // Tapping the picked option of a required group keeps it and just closes the list.
    onToggle.mockClear();
    fireEvent.click(box);
    fireEvent.click(screen.getByRole('radio', { name: /^Milk/ }));
    expect(onToggle).not.toHaveBeenCalled();
    expect(box).toHaveAttribute('aria-expanded', 'false');
  });

  it('opens a required dropdown with nothing picked, so the cashier sees the choices', () => {
    renderGroup({ name: 'Beans', options: [item('a', 'Blend'), item('b', 'Juwara', 5000)], selectedIds: [], dropdown: true });
    expect(screen.getByRole('button', { name: 'Beans None', expanded: true })).toBeInTheDocument();
    expect(screen.getByRole('radiogroup', { name: 'Beans' })).toBeVisible();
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
