import { PALETTE } from './src/lib/theme.js';

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      // Every colour comes from src/lib/theme.js so the SVG charts and the
      // utility classes can never drift apart.
      colors: PALETTE,
      // Tailwind's built-in ring default is blue-500. Nothing should be able to
      // paint a stray blue focus ring just by using `ring-2` on its own.
      ringColor: { DEFAULT: PALETTE.primary },
      ringOffsetColor: { DEFAULT: PALETTE.background },
      fontFamily: {
        sans: ['"IBM Plex Sans"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      boxShadow: {
        // Neumorphism on a near-black slab: the dark side is pure black (there
        // is no darker blue left to shade with), and the light side is a faint
        // teal bloom rather than grey, which is what keeps the surface from
        // looking like flat charcoal. Kept low-emission per OLED dark-mode
        // guidance.
        neu: '9px 9px 20px rgba(0, 0, 0, 0.92), -7px -7px 18px rgba(69, 162, 158, 0.13)',
        'neu-sm': '5px 5px 12px rgba(0, 0, 0, 0.85), -4px -4px 11px rgba(69, 162, 158, 0.11)',
        'neu-xs': '3px 3px 7px rgba(0, 0, 0, 0.72), -2px -2px 6px rgba(69, 162, 158, 0.09)',
        // Pressed / carved-in surfaces (inputs, wells, tables).
        'neu-inset': 'inset 6px 6px 13px rgba(0, 0, 0, 0.95), inset -5px -5px 12px rgba(69, 162, 158, 0.10)',
        'neu-inset-sm': 'inset 4px 4px 8px rgba(0, 0, 0, 0.88), inset -3px -3px 7px rgba(69, 162, 158, 0.09)',
        // The one place the neon is allowed to glow: the primary action.
        'neu-primary': '6px 6px 14px rgba(0, 0, 0, 0.8), -4px -4px 14px rgba(102, 252, 241, 0.30)',
        'neu-accent': '5px 5px 12px rgba(0, 0, 0, 0.78), -3px -3px 11px rgba(69, 162, 158, 0.28)',
      },
    },
  },
  plugins: [],
};
