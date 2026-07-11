// Chart + wallet colors: a colorblind-validated categorical palette, used in
// this fixed order (the order itself is the CVD-safety mechanism).
export const PALETTE = [
  '#2a78d6', // blue
  '#1baf7a', // aqua
  '#eda100', // yellow
  '#008300', // green
  '#4a3aa7', // violet
  '#e34948', // red
  '#e87ba4', // magenta
  '#eb6834', // orange
];

// Chart chrome (light surface).
export const INK = '#0b0b0b';
export const INK_MUTED = '#898781';
export const GRID = '#e1e0d9';
export const SURFACE = '#fcfcfb';

// Semantic roles used across charts, chosen from the palette.
export const COLOR_INCOME = '#2a78d6';   // blue
export const COLOR_SPENDING = '#eb6834'; // orange
export const COLOR_NET = '#008300';      // green
export const COLOR_VALUE = '#2a78d6';    // portfolio value line
export const COLOR_BASIS = '#898781';    // invested basis (dashed, recessive)

// Text-safe status colors (for numbers, badges).
export const TEXT_GOOD = '#006300';
export const TEXT_BAD = '#d03b3b';

export const chartMargin = { top: 8, right: 12, bottom: 0, left: 0 };

export const tooltipStyle = {
  background: SURFACE,
  border: '1px solid rgba(11,11,11,0.10)',
  borderRadius: 8,
  boxShadow: '0 4px 16px rgba(0,0,0,0.08)',
  fontSize: 13,
  color: INK,
};
