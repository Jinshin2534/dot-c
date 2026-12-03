// 画像の切り抜き・縮小（面積平均）・明るさ等の調整

/** 出力 W×H に合わせて、元画像の中央から切り抜く範囲を返す（cover） */
export function coverRect(srcW, srcH, W, H) {
  const target = W / H, src = srcW / srcH;
  if (src > target) {
    const sw = srcH * target;
    return { sx: (srcW - sw) / 2, sy: 0, sw, sh: srcH };
  }
  const sh = srcW / target;
  return { sx: 0, sy: (srcH - sh) / 2, sw: srcW, sh };
}

/** 縦横比を保ったときの高さ */
export function fitHeight(srcW, srcH, W) {
  return Math.max(1, Math.round((W * srcH) / srcW));
}

/**
 * 面積平均で縮小。src = {data: RGBA, width, height}
 * 透明部分は白の上に置いた色として扱う。戻り値は Float32Array(W*H*3)
 */
export function resampleBox(src, rect, W, H) {
  const { data, width } = src;
  const out = new Float32Array(W * H * 3);
  const { sx, sy, sw, sh } = rect;
  const stepX = sw / W, stepY = sh / H;
  for (let oy = 0; oy < H; oy++) {
    const y0 = sy + oy * stepY, y1 = y0 + stepY;
    for (let ox = 0; ox < W; ox++) {
      const x0 = sx + ox * stepX, x1 = x0 + stepX;
      let r = 0, g = 0, b = 0, wsum = 0;
      for (let py = Math.floor(y0); py < Math.ceil(y1); py++) {
        const wy = Math.min(py + 1, y1) - Math.max(py, y0);
        if (wy <= 0) continue;
        for (let px = Math.floor(x0); px < Math.ceil(x1); px++) {
          const wx = Math.min(px + 1, x1) - Math.max(px, x0);
          if (wx <= 0) continue;
          const w = wx * wy;
          const i = (py * width + px) * 4;
          const a = data[i + 3] / 255;
          r += (data[i] * a + 255 * (1 - a)) * w;
          g += (data[i + 1] * a + 255 * (1 - a)) * w;
          b += (data[i + 2] * a + 255 * (1 - a)) * w;
          wsum += w;
        }
      }
      const o = (oy * W + ox) * 3;
      out[o] = r / wsum; out[o + 1] = g / wsum; out[o + 2] = b / wsum;
    }
  }
  return out;
}

/** brightness: -100..100, contrast: -100..100, saturation: -100..100 */
export function adjust(rgb, { brightness = 0, contrast = 0, saturation = 0 } = {}) {
  if (!brightness && !contrast && !saturation) return rgb;
  const out = new Float32Array(rgb.length);
  const c = (contrast + 100) / 100, s = (saturation + 100) / 100, bOff = brightness * 1.28;
  for (let i = 0; i < rgb.length; i += 3) {
    let r = rgb[i], g = rgb[i + 1], b = rgb[i + 2];
    const gray = 0.299 * r + 0.587 * g + 0.114 * b;
    r = gray + (r - gray) * s; g = gray + (g - gray) * s; b = gray + (b - gray) * s;
    r = (r - 128) * c + 128 + bOff; g = (g - 128) * c + 128 + bOff; b = (b - 128) * c + 128 + bOff;
    out[i] = Math.min(255, Math.max(0, r));
    out[i + 1] = Math.min(255, Math.max(0, g));
    out[i + 2] = Math.min(255, Math.max(0, b));
  }
  return out;
}
