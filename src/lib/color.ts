export interface AccentPair {
  /** Primary accent as `r, g, b` (use inside rgb(var(--accent) / .4)). */
  a: string;
  /** Secondary accent as `r, g, b`. */
  b: string;
  /** CSS colour string of the primary. */
  css: string;
  /** CSS colour string of the secondary. */
  css2: string;
}

export const DEFAULT_ACCENT: AccentPair = {
  a: "242, 168, 92",
  b: "255, 106, 122",
  css: "rgb(242, 168, 92)",
  css2: "rgb(255, 106, 122)",
};

const cache = new Map<string, AccentPair>();
const pending = new Map<string, Promise<AccentPair>>();

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  h = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

/** Put every sampled colour into a range that reads well as a UI accent. */
function toPair(r: number, g: number, b: number, r2: number, g2: number, b2: number): AccentPair {
  const [h, s, l] = rgbToHsl(r, g, b);
  const sat = Math.max(0.52, Math.min(0.92, s + 0.22));
  const light = Math.max(0.56, Math.min(0.72, l));
  const [pr, pg, pb] = hslToRgb(h, sat, light);

  const [h2, s2] = rgbToHsl(r2, g2, b2);
  const hue2 = s2 > 0.14 ? h2 : h + 38;
  const [sr, sg, sb] = hslToRgb(hue2, 0.72, 0.6);

  return {
    a: `${pr}, ${pg}, ${pb}`,
    b: `${sr}, ${sg}, ${sb}`,
    css: `rgb(${pr}, ${pg}, ${pb})`,
    css2: `rgb(${sr}, ${sg}, ${sb})`,
  };
}

function analyse(source: CanvasImageSource, sw: number, sh: number): AccentPair | null {
  const size = 24;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, sw, sh, 0, 0, size, size);
  const data = ctx.getImageData(0, 0, size, size).data;

  type Pixel = { r: number; g: number; b: number; h: number; s: number; l: number; weight: number };
  const pixels: Pixel[] = [];
  const hueBins = new Array<number>(24).fill(0);

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const [h, s, l] = rgbToHsl(r, g, b);
    const weight = 0.15 + s;
    pixels.push({ r, g, b, h, s, l, weight });
    if (l > 0.08 && l < 0.94 && s > 0.08) {
      hueBins[Math.floor(h / 15) % 24] += weight * s;
    }
  }
  if (pixels.length === 0) return null;

  // Dominant hue: 24-bin histogram smoothed across neighbours.
  let bestBin = -1;
  let bestWeight = 0;
  for (let i = 0; i < 24; i += 1) {
    const smoothed = hueBins[(i + 23) % 24] * 0.5 + hueBins[i] + hueBins[(i + 1) % 24] * 0.5;
    if (smoothed > bestWeight) {
      bestWeight = smoothed;
      bestBin = i;
    }
  }
  if (bestBin < 0) return DEFAULT_ACCENT; // greyscale art

  // Primary = pixels near the dominant hue; secondary = a contrasting hue.
  let r = 0, g = 0, b = 0, w = 0;
  let r2 = 0, g2 = 0, b2 = 0, w2 = 0;
  for (const px of pixels) {
    if (px.l <= 0.08 || px.l >= 0.94) continue;
    const bin = Math.floor(px.h / 15) % 24;
    const distance = Math.min((bin - bestBin + 24) % 24, (bestBin - bin + 24) % 24);
    const weight = px.weight * (px.s + 0.1);
    if (distance <= 1) {
      r += px.r * weight; g += px.g * weight; b += px.b * weight; w += weight;
    } else if (distance >= 3 && distance <= 9) {
      r2 += px.r * weight; g2 += px.g * weight; b2 += px.b * weight; w2 += weight;
    }
  }
  if (w === 0) return DEFAULT_ACCENT;
  if (w2 === 0) {
    r2 = r; g2 = g; b2 = b; w2 = w;
  }
  return toPair(r / w, g / w, b / w, r2 / w2, g2 / w2, b2 / w2);
}

/**
 * Read a palette from cover art. All covers in Side B are same-origin (proxied),
 * so the canvas is never tainted.
 */
export function extractAccent(url: string | undefined, fallback: AccentPair = DEFAULT_ACCENT): Promise<AccentPair> {
  if (!url) return Promise.resolve(fallback);
  const cached = cache.get(url);
  if (cached) return Promise.resolve(cached);
  const inflight = pending.get(url);
  if (inflight) return inflight;
  const job = new Promise<AccentPair>((resolve) => {
    const img = new Image();
    img.decoding = "async";
    if (/^https?:/i.test(url)) img.crossOrigin = "anonymous";
    const done = (value: AccentPair) => {
      cache.set(url, value);
      pending.delete(url);
      resolve(value);
    };
    img.onload = () => done(analyse(img, img.naturalWidth, img.naturalHeight) || fallback);
    img.onerror = () => done(fallback);
    img.src = url;
  });
  pending.set(url, job);
  return job;
}

/** Synchronous peek so views can avoid a flash of the default colour. */
export function peekAccent(url: string | undefined): AccentPair | null {
  return url ? cache.get(url) || null : null;
}

/** Cover art for a track (local art wins when present). */
export function coverOf(track: { cover: string; localCoverUrl?: string }): string {
  return track.localCoverUrl || track.cover;
}
