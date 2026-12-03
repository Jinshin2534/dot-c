import { xtermRgb } from './xterm.js';
import { colorNameJa, letterCandidates } from './colorname.js';

const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

/** 使われている色を多い順に。 [{index, count}] */
export function colorUsage(frames) {
  const cnt = new Map();
  for (const f of frames) for (const v of f) cnt.set(v, (cnt.get(v) || 0) + 1);
  return [...cnt.entries()].map(([index, count]) => ({ index, count })).sort((a, b) => b.count - a.count || a.index - b.index);
}

/** ふちのマスでいちばん多い色（＝たぶん背景） */
export function edgeColor(frames, W, H) {
  const cnt = new Map();
  for (const f of frames) {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (y !== 0 && y !== H - 1 && x !== 0 && x !== W - 1) continue;
      const v = f[y * W + x];
      cnt.set(v, (cnt.get(v) || 0) + 1);
    }
  }
  let best = null, bc = -1;
  for (const [v, c] of cnt) if (c > bc) { bc = c; best = v; }
  return best;
}

/** 色番号 → #define の名前。背景（ふちに多い色）は _ 、あとは多い順 */
export function assignMacros(frames, W, H) {
  const usage = colorUsage(frames);
  if (W && H) {
    const bg = edgeColor(frames, W, H);
    const i = usage.findIndex((u) => u.index === bg);
    if (i > 0) usage.unshift(usage.splice(i, 1)[0]);
  }
  const used = new Set();
  const out = [];
  usage.forEach(({ index, count }, i) => {
    const [r, g, b] = xtermRgb(index);
    const label = colorNameJa(r, g, b);
    let name;
    if (i === 0) name = '_';
    else {
      name = letterCandidates(label).find((c) => !used.has(c)) || UPPER.find((c) => !used.has(c));
      if (!name) {
        outer: for (const a of UPPER) for (const b2 of UPPER) if (!used.has(a + b2)) { name = a + b2; break outer; }
      }
    }
    used.add(name);
    out.push({ index, name, label, count });
  });
  return out;
}

function cleanBase(fileName) {
  const base = (fileName || 'dot').replace(/\.c$/i, '').replace(/[^A-Za-z0-9_\-]/g, '') || 'dot';
  return base;
}

/**
 * C のソースを作る。
 * opts: { frames, W, H, notation: 'macro'|'number', cell: 'square'|'number',
 *         anim: 'enter'|'auto', delayMs, loops, fileName, comment }
 */
export function generateC(opts) {
  const {
    frames, W, H, notation = 'macro', cell = 'square', anim = 'enter',
    delayMs = 300, loops, fileName = 'dot.c', comment = true,
  } = opts;
  const N = frames.length;
  const multi = N > 1;
  const base = cleanBase(fileName);
  const L = [];

  if (comment) {
    L.push('// ==================================================');
    L.push('// 【やること】');
    L.push(`//   写真から作ったドット絵（横${W}×縦${H}${multi ? `、${N}コマ` : ''}）をターミナルに表示する`);
    if (multi) L.push(`//   画面を消してから描くので、パラパラ漫画のように動く`);
    L.push('//');
    L.push('// 【手順】');
    L.push(`//   1. gcc ${base}.c -o ${base} を実行し、./${base} を実行する${multi && anim === 'enter' ? '（Enter を何回か押す）' : ''}`);
    L.push('//');
    L.push('// 【確認できたらOK】');
    L.push(multi ? '//   ・同じ場所で、ドット絵が動いた' : '//   ・ドット絵が表示された');
    L.push('// ==================================================');
  }
  L.push('#include <stdio.h>');
  if (multi && anim === 'auto') L.push('#include <unistd.h>');
  L.push('');

  let cellText;
  if (notation === 'macro') {
    const macros = assignMacros(frames, W, H);
    const map = new Map(macros.map((m) => [m.index, m.name]));
    const width = Math.max(...macros.map((m) => m.name.length));
    for (const m of macros) L.push(`#define ${m.name.padEnd(width)} ${m.index}`);
    const parts = macros.map((m) => `${m.name} ${m.label}${m.name === '_' ? '（背景）' : ''}`);
    for (let i = 0; i < parts.length; i += 6) L.push('// ' + parts.slice(i, i + 6).join('　'));
    L.push('');
    cellText = (v) => map.get(v).padEnd(width);
  } else {
    cellText = (v) => String(v).padStart(3);
  }

  const rowsOf = (f, indent) => {
    const rows = [];
    for (let y = 0; y < H; y++) {
      const cells = [];
      for (let x = 0; x < W; x++) cells.push(cellText(f[y * W + x]));
      rows.push(`${indent}{${cells.join(',')}},`);
    }
    return rows;
  };

  if (multi) {
    L.push(`unsigned char dot[${N}][${H}][${W}] = {`);
    for (const f of frames) {
      L.push('  {');
      L.push(...rowsOf(f, '    '));
      L.push('  },');
    }
  } else {
    L.push(`unsigned char dot[${H}][${W}] = {`);
    L.push(...rowsOf(frames[0], '  '));
  }
  L.push('};');
  L.push('');

  const printCell = cell === 'number'
    ? 'printf("\\e[48;5;%dm%3d\\e[0m ", a, a);'
    : 'printf("\\e[48;5;%dm  \\e[0m", a);';

  L.push('int main(void)');
  L.push('{');
  if (!multi) {
    L.push(`  for (int y = 0; y < ${H}; y++) {`);
    L.push(`    for (int x = 0; x < ${W}; x++) {`);
    L.push('      int a = dot[y][x];');
    L.push(`      ${printCell}`);
    L.push('    }');
    L.push('    printf("\\n");');
    L.push('  }');
  } else {
    const count = loops || N * (anim === 'auto' ? 10 : 2);
    L.push(`  for (int k = 0; k < ${count}; k++) {`);
    L.push('    printf("\\e[H\\e[J\\e[?7l");   // 画面消去');
    L.push(`    int z = k % ${N};   /* 0 から ${N - 1} を順番にくり返す */`);
    L.push(`    for (int y = 0; y < ${H}; y++) {`);
    L.push(`      for (int x = 0; x < ${W}; x++) {`);
    L.push('        int a = dot[z][y][x];');
    L.push(`        ${printCell}`);
    L.push('      }');
    L.push('      printf("\\n");');
    L.push('    }');
    if (anim === 'auto') {
      L.push('    fflush(stdout);   // ためておいた表示を、いま出す');
      L.push(`    usleep(${Math.round(delayMs * 1000)});   // ${delayMs} ミリ秒待つ`);
    } else {
      L.push('    getchar();   // Enter キーを押すのを待つ');
    }
    L.push('  }');
    L.push('  printf("\\e[?7h");   // 折り返しを元に戻す');
  }
  L.push('  return 0;');
  L.push('}');
  return L.join('\n') + '\n';
}
