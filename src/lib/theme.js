// Single source of truth for colour.
//
// tailwind.config.js imports PALETTE to build the utility classes, and the SVG
// charts import CHART to draw. Nothing anywhere else should contain a hex code,
// so re-theming the panel means editing this file only.
//
// Base palette (given): near-black, elevated slate, light grey text, neon cyan,
// muted teal. Everything else here is either derived from those five or is a
// status colour that must not be brand-coloured (see STATUS below).

const BASE = {
  black: '#0B0C10', // deep background slab
  slate: '#1F2833', // raised surface that catches the neumorphic light
  grey: '#C5C6C7', // body text
  cyan: '#66FCF1', // neon accent - interactive, used sparingly
  teal: '#45A29E', // muted companion to the cyan
};

export const PALETTE = {
  background: BASE.black,
  surface: BASE.slate,
  // Derived: a step above the surface for hover and stacked cards.
  'surface-high': '#27333F',
  // Derived: the navigation rail. On a near-black base there is no room to go
  // darker, so the rail lifts very slightly instead of sinking.
  'surface-low': '#101419',
  // Derived: modal backdrop, darker than the background so a dialog reads as
  // floating above everything.
  scrim: '#040507',
  foreground: BASE.grey,
  // Derived: carved-in wells sit *below* the background.
  muted: '#151A21',
  // Derived: dimmed body text. 7.34:1 on background, 5.60:1 on surface, so it
  // stays AA even at 11px. Do not darken this further.
  'muted-foreground': '#96A0A8',
  border: '#2A3441',

  // Interactive. White on cyan is 1.25:1, so anything sitting on top of a
  // primary surface must use `on-primary`, never white.
  primary: BASE.cyan,
  'primary-soft': '#A8FFF9', // lighter cyan for hover/active text
  'on-primary': BASE.black,

  // Emphasis. `accent` is a lightened teal so it clears 4.5:1 on the surface
  // (the raw teal only reaches 4.91 and is reserved for borders and chart ink).
  accent: '#5FBFBA',
  'accent-dim': BASE.teal,
  'on-accent': BASE.black,

  // --- status colours ---------------------------------------------------
  // Deliberately outside the brand palette. A trading panel has to signal
  // profit, loss and caution instantly, and cyan/teal cannot do that. The
  // green is held 42 degrees off the cyan hue so a gain never reads as a
  // brand highlight.
  secondary: '#F5B942', // caution/warning ONLY - never decorative
  warning: '#F5B942', // explicit alias; prefer this name in new code
  gain: '#34D058',
  // Lightened twice over: the original #F04A4A was 4.10:1 on the surface, and
  // #FF5A5A still failed once a card carried a cyan or teal tint (3.73:1 on
  // bg-primary/10). This clears 4.5:1 on every tinted composite in the panel.
  loss: '#FF7A7A',
  destructive: '#FF7A7A',
};

/** Ink for hand-drawn SVG charts (candles, sparklines, axes, crosshairs). */
export const CHART = {
  up: PALETTE.gain,
  down: PALETTE.loss,
  grid: PALETTE.border,
  axis: PALETTE['muted-foreground'],
  crosshair: PALETTE['muted-foreground'],
  label: PALETTE.foreground,
  labelBg: PALETTE['surface-high'],
  plotBg: PALETTE.background,
  wick: PALETTE['muted-foreground'],
  // Indicator/overlay series, in drawing order. Cyan first (the eye goes
  // there), then teal, then the status hues, then a violet that is far from
  // everything else in the palette.
  series: [PALETTE.primary, PALETTE['accent-dim'], PALETTE.gain, PALETTE.loss, PALETTE.secondary, '#A78BFA'],
  // Correlation buckets on the portfolio donut. Distinct hues, all >=3:1 on
  // the background so the slices stay separable.
  buckets: {
    majors: PALETTE.primary,
    l1: PALETTE['accent-dim'],
    infra: '#A78BFA',
    memes: PALETTE.secondary,
    exchange: PALETTE.gain,
    defi: '#F472B6',
    stable: PALETTE['muted-foreground'],
    other: '#64748B',
  },
};

/** Backdrop for modal overlays: the background slab at high opacity. */
export const SCRIM = 'rgba(4, 5, 7, 0.78)';

// No default export on purpose: Tailwind loads its config through jiti, and a
// default that aliases a named export makes jiti's lazy getters cycle, which
// blows the stack inside Tailwind's cloneDeep.
