/** The site's mark as raw pixels: written to PNG by the build, and given to Chrome for the marked state. */
export interface IconColors {
  idle: string;
  known: string;
  mark: string;
}
export type IconState = 'idle' | 'known';
export const ICON_SIZES = [16, 32, 48, 128];

/** On a 32-unit grid, as in the site's favicon: x, y, width, height. */
const BARS = [[6, 6, 6, 20], [15, 14, 6, 12]] as const;
/** The known state adds a block above the second bar, so it does not rely on colour. */
const FLAG = [15, 6, 11, 5] as const;

const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

export function iconPixels(size: number, state: IconState, colors: IconColors): Uint8ClampedArray<ArrayBuffer> {
  const px = new Uint8ClampedArray(size * size * 4);
  const [ground, mark] = [rgb(colors[state]), rgb(colors.mark)];
  const shapes = state === 'known' ? [...BARS, FLAG] : BARS;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [u, v] = [((x + 0.5) * 32) / size, ((y + 0.5) * 32) / size];
      const inside = shapes.some(([sx, sy, w, h]) => u >= sx && u < sx + w && v >= sy && v < sy + h);
      px.set([...(inside ? mark : ground), 255], (y * size + x) * 4);
    }
  }
  return px;
}
