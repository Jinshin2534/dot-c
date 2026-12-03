import { buildPalette, nearestPos, rgbToLab } from './xterm.js';

/** RGB(Float32Array) → xterm 色番号(Uint8Array)。dither=true でフロイド–スタインバーグ */
export function mapToPalette(rgb, W, H, pal, { dither = false } = {}) {
  const out = new Uint8Array(W * H);
  if (!dither) {
    for (let p = 0; p < W * H; p++) {
      out[p] = pal.indices[nearestPos(pal, rgb[p * 3], rgb[p * 3 + 1], rgb[p * 3 + 2])];
    }
    return out;
  }
  const buf = Float32Array.from(rgb);
  const push = (x, y, er, eg, eb, k) => {
    if (x < 0 || x >= W || y >= H) return;
    const o = (y * W + x) * 3;
    buf[o] += er * k; buf[o + 1] += eg * k; buf[o + 2] += eb * k;
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 3;
      const pos = nearestPos(pal, buf[o], buf[o + 1], buf[o + 2]);
      out[y * W + x] = pal.indices[pos];
      const [pr, pg, pb] = pal.rgb[pos];
      const er = Math.max(-255, Math.min(255, buf[o] - pr));
      const eg = Math.max(-255, Math.min(255, buf[o + 1] - pg));
      const eb = Math.max(-255, Math.min(255, buf[o + 2] - pb));
      push(x + 1, y, er, eg, eb, 7 / 16);
      push(x - 1, y + 1, er, eg, eb, 3 / 16);
      push(x, y + 1, er, eg, eb, 5 / 16);
      push(x + 1, y + 1, er, eg, eb, 1 / 16);
    }
  }
  return out;
}

/**
 * 色数を n 色以下にしぼったパレットを作る。
 * 複数コマの画素をまとめて Lab 空間で k-means → 各中心にいちばん近い xterm 色。
 */
export function limitedPalette(rgbs, n, basePal) {
  // 画素が多いときは間引いて k-means を軽くする
  const total = rgbs.reduce((a, r) => a + r.length / 3, 0);
  const stride = Math.max(1, Math.floor(total / 12000));
  const pts = [];
  for (const rgb of rgbs) {
    for (let i = 0; i < rgb.length; i += 3 * stride) pts.push(rgbToLab(rgb[i], rgb[i + 1], rgb[i + 2]));
  }
  if (pts.length === 0) return basePal;
  // 先に xterm 色へ寄せた時点で n 色以内なら、それをそのまま使う
  const direct = new Set();
  for (const rgb of rgbs) {
    for (let i = 0; i < rgb.length; i += 3) direct.add(basePal.indices[nearestPos(basePal, rgb[i], rgb[i + 1], rgb[i + 2])]);
  }
  if (direct.size <= n) return buildPalette([...direct]);

  // k-means++（決まった種で毎回同じ結果に）
  let seed = 12345;
  const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
  const d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  const centers = [pts[Math.floor(rand() * pts.length)].slice()];
  const dist = pts.map((p) => d2(p, centers[0]));
  while (centers.length < n) {
    const total = dist.reduce((a, b) => a + b, 0);
    if (total === 0) break;
    let r = rand() * total, k = 0;
    while (k < pts.length - 1 && (r -= dist[k]) > 0) k++;
    centers.push(pts[k].slice());
    for (let i = 0; i < pts.length; i++) dist[i] = Math.min(dist[i], d2(pts[i], centers[centers.length - 1]));
  }
  const assign = new Int32Array(pts.length);
  for (let iter = 0; iter < 12; iter++) {
    for (let i = 0; i < pts.length; i++) {
      let best = 0, bd = Infinity;
      for (let c = 0; c < centers.length; c++) {
        const d = d2(pts[i], centers[c]);
        if (d < bd) { bd = d; best = c; }
      }
      assign[i] = best;
    }
    const sum = centers.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < pts.length; i++) {
      const s = sum[assign[i]];
      s[0] += pts[i][0]; s[1] += pts[i][1]; s[2] += pts[i][2]; s[3]++;
    }
    centers.forEach((c, j) => { if (sum[j][3]) { c[0] = sum[j][0] / sum[j][3]; c[1] = sum[j][1] / sum[j][3]; c[2] = sum[j][2] / sum[j][3]; } });
  }
  const chosen = new Set();
  for (const c of centers) {
    let best = 0, bd = Infinity;
    basePal.lab.forEach((p, i) => { const d = d2(p, c); if (d < bd) { bd = d; best = i; } });
    chosen.add(basePal.indices[best]);
  }
  return buildPalette([...chosen]);
}
