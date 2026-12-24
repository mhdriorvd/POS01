import { expect } from 'vitest';

const CONTROL_SELECTOR = 'button, [role="tab"], [role="button"], a[href]';

/** A border that outlines a control: the input, legacy control or destructive border token. */
const BORDERED_CONTROL_CLASS =
  /border-\[var\(--color-(?:border-input|border-control|destructive)\)\]/;

/** A hard-coded hex color inside a Tailwind arbitrary value, e.g. `bg-[#1C1917]/50`. */
const HEX_IN_ARBITRARY_VALUE = /\[[^\]]*#[0-9a-fA-F]/;

function describeControl(el: Element): string {
  const label = el.getAttribute('aria-label') ?? el.textContent ?? '';
  const text = label.trim().replace(/\s+/g, ' ');
  return text === '' ? `<${el.tagName.toLowerCase()}> (no text)` : text;
}

/**
 * Part 1 theme guard: buttons, tabs, role="button" elements and links never carry the
 * input, control or destructive outline, and never hard-code a hex color. Only inputs,
 * selects and textareas keep a control border. Warning borders, accent or ink selection
 * borders and `border-transparent` are allowed.
 *
 * Fails with the accessible text of each offending control so the screen test points at it.
 */
export function expectNoBorderedControls(root: HTMLElement): void {
  const controls = Array.from(root.querySelectorAll<HTMLElement>(CONTROL_SELECTOR));
  if (root.matches(CONTROL_SELECTOR)) {
    controls.unshift(root);
  }

  const offenders = controls
    .filter((el) => {
      const cls = el.getAttribute('class') ?? '';
      return BORDERED_CONTROL_CLASS.test(cls) || HEX_IN_ARBITRARY_VALUE.test(cls);
    })
    .map(describeControl);

  expect(offenders, 'controls with a border or a hard-coded hex color').toEqual([]);
}
