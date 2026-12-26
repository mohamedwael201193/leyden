/** Tails of the ridges, left and right. Uneven on purpose, as on a real finger. */
export const RIDGES: [number, number, number][] = [
  [21, 34, 58],
  [31, 62, 40],
  [41, 44, 70],
  [51, 66, 48],
  [61, 40, 54],
  [71, 28, 18],
];
export const ridge = ([r, left, right]: [number, number, number]) => `M${80 - r} ${82 + left}V82a${r} ${r} 0 0 1 ${r * 2} 0v${right}`;
