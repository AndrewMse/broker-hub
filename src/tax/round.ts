/**
 * Rounds halves away from zero. A figure like 1.005 is kept as a hair less, and adding up many of them
 * makes the hair a little longer, so whatever is that close to a half is one. Pure.
 */
function roundTo(x: number, digits: number) {
  const scale = 10 ** digits;
  const size = Math.abs(x) * scale;
  const rounded = Math.round(size + Math.min(0.01, 1e-7 + size * 1e-14)) / scale;
  return x < 0 && rounded ? -rounded : rounded;
}

export const round2 = (x: number) => roundTo(x, 2);
/** Tax and contributions are in whole lei */
export const wholeLei = (x: number) => roundTo(x, 0);
