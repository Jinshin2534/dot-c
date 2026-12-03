// xterm 256色の番号 → RGB と、色の近さ（CIELAB）での最近傍探し
export const LEVELS = [0, 95, 135, 175, 215, 255];
const SYSTEM = [
  [0, 0, 0], [128, 0, 0], [0, 128, 0], [128, 128, 0], [0, 0, 128], [128, 0, 128], [0, 128, 128], [192, 192, 192],
  [128, 128, 128], [255, 0, 0], [0, 255, 0], [255, 255, 0], [0, 0, 255], [255, 0, 255], [0, 255, 255], [255, 255, 255],
];

export function xtermRgb(i) {
  if (i < 16) return SYSTEM[i].slice();
  if (i < 232) {
    const n = i - 16;
    return [LEVELS[Math.floor(n / 36)], LEVELS[Math.floor(n / 6) % 6], LEVELS[n % 6]];
  }
  const v = 8 + (i - 232) * 10;
  return [v, v, v];
}

function lin(c) {
  c /= 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
function f(t) {
  return t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116;
}
export function rgbToLab(r, g, b) {
  const R = lin(r), G = lin(g), B = lin(b);
  const x = (0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047;
  const y = 0.2126729 * R + 0.7151522 * G + 0.072175 * B;
  const z = (0.0193339 * R + 0.119192 * G + 0.9503041 * B) / 1.08883;
  const fx = f(x), fy = f(y), fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** 使う色番号のリストからパレットを作る。useSystem=false なら 0〜15（端末の設定で色が変わる）を除く */
export function allIndices(useSystem = false) {
  const out = [];
  for (let i = useSystem ? 0 : 16; i < 256; i++) out.push(i);
  return out;
}

export function buildPalette(indices) {
  const uniq = [...new Set(indices)];
  const rgb = uniq.map(xtermRgb);
  const lab = rgb.map(([r, g, b]) => rgbToLab(r, g, b));
  return { indices: uniq, rgb, lab, cache: new Map() };
}

/** いちばん近い色の「パレット内の位置」を返す */
export function nearestPos(pal, r, g, b) {
  r = r < 0 ? 0 : r > 255 ? 255 : Math.round(r);
  g = g < 0 ? 0 : g > 255 ? 255 : Math.round(g);
  b = b < 0 ? 0 : b > 255 ? 255 : Math.round(b);
  const key = (r << 16) | (g << 8) | b;
  const hit = pal.cache.get(key);
  if (hit !== undefined) return hit;
  const [L, A, B] = rgbToLab(r, g, b);
  let best = 0, bd = Infinity;
  for (let i = 0; i < pal.lab.length; i++) {
    const p = pal.lab[i];
    const d = (p[0] - L) ** 2 + (p[1] - A) ** 2 + (p[2] - B) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  if (pal.cache.size > 200000) pal.cache.clear();
  pal.cache.set(key, best);
  return best;
}

export function nearestIndex(pal, r, g, b) {
  return pal.indices[nearestPos(pal, r, g, b)];
}
