import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { xtermRgb, buildPalette, nearestIndex, allIndices } from '../src/lib/xterm.js';
import { coverRect, fitHeight, resampleBox, adjust } from '../src/lib/image.js';
import { mapToPalette, limitedPalette } from '../src/lib/quantize.js';
import { assignMacros, generateC } from '../src/lib/codegen.js';
import { colorNameJa } from '../src/lib/colorname.js';

// 例題のすだちくん 16×16（dot13.c）
const SUDACHI = [
  159,159,159,159, 22,159, 22,159, 22,159,159,159,159,159,233,159,
  159,159,159,159,159, 22, 22, 22,159,159,159,159,159,233,231,233,
  159,159,159,159,233,233,233,233,233,233,159,159,159,233,231,233,
  159,159,233,233, 34, 34, 34, 34, 34, 34,233,233,159,233,231,233,
  159,233, 34, 34, 34, 34, 34, 34, 34, 34, 34, 34,233,233,231,233,
  159,233, 34, 34,233, 34, 34, 34, 34,233, 34, 34,233,233,231,233,
  233, 34, 34,233, 34,233, 34, 34,233, 34,233, 34, 34,233,231,233,
  233, 34, 34, 34,233,231,231,231,231,233, 34, 34, 34,233,231,233,
  233, 34, 34, 34, 34,233,231,231,233, 34, 34, 34, 34,233,231,233,
  159,233, 34, 34, 34, 34,233,233, 34, 34, 34, 34,233,233,231,233,
  159,159,233,233, 34, 34, 34, 34, 34, 34,233,233,231,231,233,159,
  159,160,160,233, 19,231, 19, 19,231, 19,233,231,233,159,159,159,
  160,160,160,233, 19,160, 19, 19,160, 19,233,159,159,159,159,159,
  159,160,160,233, 19, 19, 19, 19, 19, 19,233,159,159,159,159,159,
  159,159,160,160,233,233,233,233,233,233,233,159,159,159,159,159,
  159,159,159,159,159,233,231,233,233,231,233,159,159,159,159,159,
];

describe('xterm', () => {
  it('色番号 → RGB', () => {
    expect(xtermRgb(16)).toEqual([0, 0, 0]);
    expect(xtermRgb(231)).toEqual([255, 255, 255]);
    expect(xtermRgb(159)).toEqual([175, 255, 255]);
    expect(xtermRgb(160)).toEqual([215, 0, 0]);
    expect(xtermRgb(232)).toEqual([8, 8, 8]);
    expect(xtermRgb(255)).toEqual([238, 238, 238]);
  });
  it('パレットの色そのものは自分に戻る', () => {
    const pal = buildPalette(allIndices());
    for (const i of [22, 34, 159, 160, 19, 231, 240]) {
      const [r, g, b] = xtermRgb(i);
      const back = nearestIndex(pal, r, g, b);
      expect(xtermRgb(back)).toEqual([r, g, b]);
    }
  });
  it('0〜15 は既定で使わない', () => {
    const pal = buildPalette(allIndices());
    expect(pal.indices[0]).toBe(16);
    expect(pal.indices.length).toBe(240);
  });
});

describe('image', () => {
  it('cover で中央を切り抜く', () => {
    expect(coverRect(200, 100, 16, 16)).toEqual({ sx: 50, sy: 0, sw: 100, sh: 100 });
    expect(coverRect(100, 200, 16, 8)).toEqual({ sx: 0, sy: 75, sw: 100, sh: 50 });
    expect(fitHeight(400, 300, 32)).toBe(24);
  });
  it('面積平均で縮小する', () => {
    // 2×1: 左が黒、右が白 → 1×1 で灰色
    const data = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255]);
    const out = resampleBox({ data, width: 2, height: 1 }, { sx: 0, sy: 0, sw: 2, sh: 1 }, 1, 1);
    expect(Math.round(out[0])).toBe(128);
  });
  it('透明は白として扱う', () => {
    const data = new Uint8ClampedArray([0, 0, 0, 0]);
    const out = resampleBox({ data, width: 1, height: 1 }, { sx: 0, sy: 0, sw: 1, sh: 1 }, 1, 1);
    expect(out[0]).toBe(255);
  });
  it('調整なしならそのまま、彩度-100で灰色', () => {
    const rgb = new Float32Array([200, 50, 50]);
    expect(adjust(rgb)).toBe(rgb);
    const g = adjust(rgb, { saturation: -100 });
    expect(g[0]).toBeCloseTo(g[1]);
  });
});

describe('quantize', () => {
  it('色数をしぼれる', () => {
    const W = 16, H = 16, rgb = new Float32Array(W * H * 3);
    for (let i = 0; i < W * H; i++) { rgb[i * 3] = (i * 7) % 256; rgb[i * 3 + 1] = (i * 13) % 256; rgb[i * 3 + 2] = (i * 29) % 256; }
    const pal = limitedPalette([rgb], 4, buildPalette(allIndices()));
    expect(pal.indices.length).toBeLessThanOrEqual(4);
    const out = mapToPalette(rgb, W, H, pal, { dither: true });
    expect(new Set(out).size).toBeLessThanOrEqual(4);
  });
  it('すだちくんの色をそのまま流すと同じ番号に戻る', () => {
    const rgb = new Float32Array(SUDACHI.flatMap((i) => xtermRgb(i)));
    const out = mapToPalette(rgb, 16, 16, buildPalette(allIndices()));
    expect([...out]).toEqual(SUDACHI);
  });
});

describe('codegen', () => {
  it('背景（ふちの色）が _ になり、黒は K、白は W', () => {
    const m = assignMacros([Uint8Array.from(SUDACHI)], 16, 16);
    expect(m[0].index).toBe(159);
    expect(m[0].name).toBe('_');
    expect(m.find((x) => x.index === 233).name).toBe('K'); // 233 は黒に近い灰
    expect(m.find((x) => x.index === 231).name).toBe('W');
    expect(m.find((x) => x.index === 160).name).toBe('R');
    expect(new Set(m.map((x) => x.name)).size).toBe(m.length);
  });
  it('色が27色を超えても名前がかぶらない', () => {
    const f = Uint8Array.from({ length: 100 }, (_, i) => 16 + i);
    const m = assignMacros([f]);
    expect(new Set(m.map((x) => x.name)).size).toBe(100);
  });
  it('色名', () => {
    expect(colorNameJa(0, 0, 0)).toBe('黒');
    expect(colorNameJa(255, 255, 255)).toBe('白');
    expect(colorNameJa(175, 255, 255)).toBe('水色');
  });

  const hasGcc = (() => { try { execFileSync('gcc', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
  const run = (src, input = '') => {
    const dir = mkdtempSync(join(tmpdir(), 'dotc-'));
    writeFileSync(join(dir, 'a.c'), src);
    execFileSync('gcc', ['-Wall', '-Werror', join(dir, 'a.c'), '-o', join(dir, 'a')], { stdio: 'pipe' });
    return execFileSync(join(dir, 'a'), { input }).toString();
  };
  const combos = [];
  for (const notation of ['macro', 'number']) for (const cell of ['square', 'number']) combos.push({ notation, cell });

  it.runIf(hasGcc).each(combos)('1コマ: $notation / $cell がコンパイルでき、すだちくんがそのまま出る', ({ notation, cell }) => {
    const src = generateC({ frames: [Uint8Array.from(SUDACHI)], W: 16, H: 16, notation, cell, fileName: 'dot18.c' });
    const out = run(src);
    const nums = [...out.matchAll(/\x1b\[48;5;(\d+)m/g)].map((m) => +m[1]);
    expect(nums).toEqual(SUDACHI);
    expect(out.split('\n').length - 1).toBe(16);
  });

  const MML_LIB = process.env.MML_LIB
    ?? '/Users/nokokoro/Documents/portfolio/assets/inbox/06_design_sources/Lessons/基礎プログラミング/kiso-prog2-09-1203/mml/mml_lib.h';
  const hasMml = hasGcc && existsSync(MML_LIB);
  it.runIf(hasMml).each(combos)('kadai.c 形式: $notation / $cell が本物の mml_lib.h でコンパイルでき、曲とコマが出る', ({ notation, cell }) => {
    // 色を120色使って2文字の名前まで出す（SR / PI / UC とぶつからないこと）
    const many = Uint8Array.from({ length: 16 * 16 }, (_, i) => 16 + (i % 120));
    const frames = [Uint8Array.from(SUDACHI), many];
    const src = generateC({ frames, W: 16, H: 16, notation, cell, template: 'kadai', delayMs: 1, loops: 4, theme: 'char theme[] =\n  "T150 @4 O5 L8"  // 前半\n  "C D E"\n  ;' });
    expect(src).toContain('#include "../mml/mml_lib.h"');
    expect(src).not.toMatch(/#define (SR|PI|UC) /);
    const root = mkdtempSync(join(tmpdir(), 'kadai-'));
    mkdirSync(join(root, 'mml')); mkdirSync(join(root, 'kadai'));
    copyFileSync(MML_LIB, join(root, 'mml', 'mml_lib.h'));
    const dir = join(root, 'kadai');
    writeFileSync(join(dir, 'kadai.c'), src.replace('afplay theme.wav &', 'true'));
    execFileSync('gcc', ['-Wall', '-Werror', 'kadai.c', '-o', 'kadai', '-lm'], { cwd: dir, stdio: 'pipe' });
    const out = execFileSync(join(dir, 'kadai'), { cwd: dir }).toString();
    expect(existsSync(join(dir, 'theme.wav'))).toBe(true);
    const nums = [...out.matchAll(/\x1b\[48;5;(\d+)m/g)].map((m) => +m[1]);
    expect(nums).toEqual([...SUDACHI, ...many, ...SUDACHI, ...many]);
  });

  it.runIf(hasGcc).each(['enter', 'auto'])('アニメ(%s): コマが順番に出る', (anim) => {
    const f0 = Uint8Array.from(SUDACHI), f1 = Uint8Array.from(SUDACHI.map((v) => (v === 159 ? 231 : v)));
    const src = generateC({ frames: [f0, f1], W: 16, H: 16, anim, delayMs: 1, loops: 4 });
    const out = run(src, '\n\n\n\n');
    const nums = [...out.matchAll(/\x1b\[48;5;(\d+)m/g)].map((m) => +m[1]);
    expect(nums.length).toBe(256 * 4);
    expect(nums.slice(256, 512)).toEqual([...f1]);
    expect(nums.slice(512, 768)).toEqual(SUDACHI);
    expect(out.match(/\x1b\[H\x1b\[J/g).length).toBe(4);
  });

  it.runIf(hasGcc)('横長（48×20）・色数多めでもコンパイルできる', () => {
    const W = 48, H = 20;
    const f = Uint8Array.from({ length: W * H }, (_, i) => 16 + (i % 240));
    const out = run(generateC({ frames: [f], W, H }));
    expect([...out.matchAll(/\x1b\[48;5;(\d+)m/g)].length).toBe(W * H);
  });
});
