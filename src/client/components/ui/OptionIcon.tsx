import type { StandardOptionKey } from '../../../shared/standardGroups';

/** The standard options that carry a cup picture: Temperature (Iced, Hot) and Size. */
export type OptionIconKey = Extract<StandardOptionKey, 'ICED' | 'HOT' | 'REGULAR' | 'LARGE' | 'JUMBO'>;

const ICON_KEYS: ReadonlySet<StandardOptionKey> = new Set(['ICED', 'HOT', 'REGULAR', 'LARGE', 'JUMBO']);

export function optionIconKey(presetKey: StandardOptionKey | null | undefined): OptionIconKey | undefined {
  return presetKey && ICON_KEYS.has(presetKey) ? (presetKey as OptionIconKey) : undefined;
}

const STROKE = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinejoin: 'round',
  strokeLinecap: 'round',
} as const;
const TINT = { fill: 'currentColor', fillOpacity: 0.22 } as const;

/** A takeaway cup with a lid and a tinted sleeve; the Size cups grow Regular, Large, Jumbo. */
interface CupShape {
  band: string;
  body: string;
  rim: { x: number; y: number; width: number };
  lid: string;
}

const CUPS: Record<Exclude<OptionIconKey, 'ICED'>, CupShape> = {
  HOT: {
    band: 'M9.07 19.39H22.93L22.19 24.66H9.81Z',
    body: 'M8.25 13.5L10.42 29H21.58L23.75 13.5M9.07 19.39H22.93M9.81 24.66H22.19',
    rim: { x: 7.25, y: 10.5, width: 17.5 },
    lid: 'M9.75 10.5L11.25 8H20.75L22.25 10.5',
  },
  REGULAR: {
    band: 'M11.09 22.8H20.91L20.39 26.2H11.61Z',
    body: 'M10.5 19L12.04 29H19.96L21.5 19M11.09 22.8H20.91M11.61 26.2H20.39',
    rim: { x: 9.5, y: 16, width: 13 },
    lid: 'M12 16L13.5 13.5H18.5L20 16',
  },
  LARGE: {
    band: 'M9.97 20.32H22.03L21.39 25.08H10.61Z',
    body: 'M9.25 15L11.14 29H20.86L22.75 15M9.97 20.32H22.03M10.61 25.08H21.39',
    rim: { x: 8.25, y: 12, width: 15.5 },
    lid: 'M10.75 12L12.25 9.5H19.75L21.25 12',
  },
  JUMBO: {
    band: 'M8.85 17.53H23.15L22.39 23.82H9.61Z',
    body: 'M8 10.5L10.24 29H21.76L24 10.5M8.85 17.53H23.15M9.61 23.82H22.39',
    rim: { x: 7, y: 7.5, width: 18 },
    lid: 'M9.5 7.5L11 5H21L22.5 7.5',
  },
};

/**
 * The cup picture on a Temperature or Size option (owner's call 2026-12-30, from a reference with
 * an iced cup and a lidded hot cup). Line art in currentColor, so it follows the option's text:
 * ink on the track, white on the picked segment, grey when locked or sold out. Decorative: the
 * option's name already says Iced, Hot or Large.
 */
export function OptionIcon({ kind, size = 32 }: { kind: OptionIconKey; size?: number }) {
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
      data-option-icon={kind}
      className="shrink-0"
    >
      {kind === 'ICED' ? (
        <>
          <path d="M9.5 15L11 29H21L22.5 15Z" {...TINT} />
          <path d="M8.6 11L11 29H21L23.4 11" {...STROKE} />
          <rect x={7.5} y={8} width={17} height={3} rx={1.5} {...STROKE} />
          <path d="M17.5 8L19.5 2.5H22.5" {...STROKE} />
          <rect x={12.3} y={17.6} width={3.6} height={3.6} rx={0.8} transform="rotate(-14 14.1 19.4)" {...STROKE} strokeWidth={1.4} />
          <rect x={16.2} y={21.4} width={3.6} height={3.6} rx={0.8} transform="rotate(12 18 23.2)" {...STROKE} strokeWidth={1.4} />
        </>
      ) : (
        <>
          <path d={CUPS[kind].band} {...TINT} />
          <path d={CUPS[kind].body} {...STROKE} />
          <rect {...CUPS[kind].rim} height={3} rx={1.5} {...STROKE} />
          <path d={CUPS[kind].lid} {...STROKE} />
          {kind === 'HOT' ? <path d="M13.5 6.5c-1-1.2 1-2 0-3.5M18.5 6.5c-1-1.2 1-2 0-3.5" {...STROKE} strokeWidth={1.5} /> : null}
        </>
      )}
    </svg>
  );
}
