import { xtermRgb } from './xterm.js';
import { colorNameJa, letterCandidates } from './colorname.js';

const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
const RESERVED = ['SR', 'PI', 'UC'];

export const DEFAULT_THEME = 'T150 @1 Q6 V8 O5 L8\nC E G >C4 <G4 E8\nF A >C4 <B G E4.';

/**
 * MML を C の文字列リテラル（1行ずつ）にする。
 * MML だけでも、kadai.c の theme[] 部分（"..." と // コメント入り）を貼っても通す。
 */
export function themeLines(mml) {
  const lines = [];
  for (let raw of String(mml || '').split(/\r?\n/)) {
    const quoted = [...raw.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1].replace(/\\(.)/g, '$1'));
    if (quoted.length) raw = quoted.join(' ');
    else {
      raw = raw.replace(/\/\/.*$/, '');
      if (/char\s+\w+\s*\[\s*\]\s*=|^\s*;\s*$/.test(raw)) continue;
    }
    const l = raw.replace(/[";]/g, '').trim();
    if (l) lines.push(l);
  }
  if (!lines.length) lines.push('R1');
  return lines.map((l) => `"${l} "`);
}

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
  // mml_lib.h が先に #define している名前（SR, PI, UC）とぶつからないように
  const used = new Set(RESERVED);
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
    delayMs = 300, loops, fileName = 'dot.c', comment = true, template = 'plain', theme,
  } = opts;
  if (template === 'kadai') return generateKadai(opts);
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

/**
 * 課題の kadai.c と同じ形（テーマ曲 MML ＋ 自動で動くドット絵）で出す。
 * mml_lib.h は ../mml/ にある前提（kadai フォルダの中に置く）。
 */
export function generateKadai(opts) {
  const {
    frames, W, H, notation = 'macro', cell = 'square',
    delayMs = 400, loops, comment = true, theme = DEFAULT_THEME,
  } = opts;
  const N = frames.length;
  const L = [];
  if (comment) {
    L.push('// ==================================================');
    L.push('// 【課題】キャラとテーマ曲を作ろう');
    L.push('//');
    L.push('// 【これは何？】');
    L.push(`//   写真から作ったドット絵（横${W}×縦${H}、${N}コマ）と、テーマ曲（MML）を同時に流す`);
    L.push('//');
    L.push('// 【動かし方】');
    L.push('//   cd kadai');
    L.push('//   gcc kadai.c -o kadai && ./kadai');
    L.push('//     → 曲が流れて、キャラが自動で動く（止めるときは control＋C）');
    L.push('//');
    L.push('// 【書き換えるところ】');
    L.push('//   ① テーマ曲：下の theme[] の MML（mml/README.md の早見表を見る）');
    L.push('//   ② 色：#define の数字');
    L.push(`//   ③ キャラ：配列 dot の中身（${N}枚）`);
    L.push('//   ④ 動きの速さ：SPEED（1コマを表示する時間。マイクロ秒）');
    L.push('// ==================================================');
  }
  L.push('#include <unistd.h>');
  L.push('#include "../mml/mml_lib.h"');
  L.push('');
  const us = Math.round(delayMs * 1000);
  const count = loops || Math.max(16, N * 2);
  L.push(`#define FRAMES ${N}        // 絵の枚数`);
  L.push(`#define LOOPS  ${count}       // 何コマ表示するか`);
  L.push(`#define SPEED  ${us}   // 1コマの表示時間（マイクロ秒。${us} = ${(us / 1e6).toFixed(2).replace(/0$/, '')}秒）`);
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

  L.push(`unsigned char dot[FRAMES][${H}][${W}] = {`);
  for (const f of frames) {
    L.push('  {');
    for (let y = 0; y < H; y++) {
      const cells = [];
      for (let x = 0; x < W; x++) cells.push(cellText(f[y * W + x]));
      L.push(`    {${cells.join(',')}},`);
    }
    L.push('  },');
  }
  L.push('};');
  L.push('');

  const printCell = cell === 'number'
    ? 'printf("\\e[48;5;%dm%3d\\e[0m ", a, a);'
    : 'printf("\\e[48;5;%dm  \\e[0m", a);';
  // 1コマぶんの文字数がまるごと入る大きさ（足りないと途中で出てチラつく）
  const per = cell === 'number' ? 22 : 19;
  const bufSize = H * (W * per + 1) + 64;

  L.push('int main(void)');
  L.push('{');
  L.push('  // ① テーマ曲を作って、裏で流す（& を付けると、鳴らしながら次に進む）');
  L.push('  char theme[] =');
  for (const l of themeLines(theme)) L.push(`    ${l}`);
  L.push('    ;');
  L.push('  mml_to_wav(theme, "theme.wav");');
  L.push('  system("afplay theme.wav &");');
  L.push('');
  L.push('  // ② キャラのアニメを表示する');
  L.push(`  static char buf[${bufSize}];   // 1コマぶんをためてから一気に出す`);
  L.push('  setvbuf(stdout, buf, _IOFBF, sizeof(buf));');
  L.push('');
  L.push('  for (int k = 0; k < LOOPS; k++) {');
  L.push('    printf("\\e[H\\e[J\\e[?7l");   // 画面消去');
  L.push(`    for (int y = 0; y < ${H}; y++) {`);
  L.push(`      for (int x = 0; x < ${W}; x++) {`);
  L.push('        int a = dot[k % FRAMES][y][x];');
  L.push(`        ${printCell}`);
  L.push('      }');
  L.push('      printf("\\n");');
  L.push('    }');
  L.push('    fflush(stdout);');
  L.push('    usleep(SPEED);   // 少し待ってから次のコマへ');
  L.push('  }');
  L.push('  printf("\\e[?7h");   // 折り返しを元に戻す');
  L.push('  fflush(stdout);');
  L.push('  return 0;');
  L.push('}');
  return L.join('\n') + '\n';
}
