import { xtermRgb, buildPalette, allIndices } from './lib/xterm.js';
import { coverRect, fitHeight, resampleBox, adjust } from './lib/image.js';
import { mapToPalette, limitedPalette } from './lib/quantize.js';
import { generateC, assignMacros, DEFAULT_THEME } from './lib/codegen.js';
import { SAMPLE } from './sample.js';

const $ = (id) => document.getElementById(id);
const MAX_SRC = 1024;
const ALL = 65; // 色の数スライダーの「ぜんぶ」

const saved = JSON.parse(localStorage.getItem('dot-c') || '{}');
const state = {
  W: 16, H: 16, lock: false, colors: 12, dither: false, system: false,
  bright: 0, contrast: 0, sat: 0,
  notation: 'macro', cell: 'square', anim: 'enter', delay: 300,
  fileName: 'dot.c', comment: true, grid: true, animMode: false,
  template: 'plain', theme: DEFAULT_THEME,
  ...saved,
};
/** @type {{canvas: HTMLCanvasElement, data: ImageData}[]} */
let frames = [];
let result = null; // { idx: Uint8Array[], W, H }
let shown = 0;
let animTimer = null;

// ---------- 画像の取り込み ----------
function toSource(img, w, h, mirror = false) {
  const s = Math.min(1, MAX_SRC / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * s));
  c.height = Math.max(1, Math.round(h * s));
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (mirror) { ctx.translate(c.width, 0); ctx.scale(-1, 1); }
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return { canvas: c, data: ctx.getImageData(0, 0, c.width, c.height) };
}

function addSource(src) {
  if (state.animMode) frames.push(src);
  else frames = [src];
  renderFrames();
  update();
}

async function loadFile(file) {
  if (!file || !file.type.startsWith('image/')) return;
  try {
    const bmp = await createImageBitmap(file);
    addSource(toSource(bmp, bmp.width, bmp.height));
    bmp.close();
  } catch {
    alertLine('この画像は読み込めませんでした');
  }
}

function alertLine(msg) {
  $('info').textContent = msg;
}

async function loadFiles(files) {
  files = [...files].filter((f) => f && f.type.startsWith('image/'));
  if (files.length > 1 && !state.animMode) setAnimMode(true); // 何枚か選んだらアニメにする
  files.sort((a, b) => a.name.localeCompare(b.name, 'ja', { numeric: true }));
  for (const f of files) await loadFile(f);
}
$('file').addEventListener('change', (e) => {
  loadFiles(e.target.files);
  e.target.value = '';
});
document.addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('drag'); });
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('drag'); });
document.addEventListener('drop', async (e) => {
  e.preventDefault();
  document.body.classList.remove('drag');
  await loadFiles(e.dataTransfer.files);
});
document.addEventListener('paste', async (e) => {
  for (const item of e.clipboardData.items) if (item.type.startsWith('image/')) await loadFile(item.getAsFile());
});

$('sample').addEventListener('click', () => {
  state.animMode = SAMPLE.length > 1;
  state.W = 16; state.H = 16; state.lock = false;
  frames = SAMPLE.map((rows) => {
    const c = document.createElement('canvas');
    c.width = c.height = 160;
    const ctx = c.getContext('2d');
    rows.forEach((row, y) => row.forEach((v, x) => {
      const [r, g, b] = xtermRgb(v);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(x * 10, y * 10, 10, 10);
    }));
    return { canvas: c, data: ctx.getImageData(0, 0, 160, 160) };
  });
  syncInputs();
  renderFrames();
  update();
});

// ---------- カメラ ----------
let stream = null;
let facing = 'user';
let liveTimer = null;
const video = $('video');

async function openCamera() {
  stopCamera();
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1280 } }, audio: false });
  } catch {
    alertLine('カメラが使えませんでした（許可を確認してください）');
    return;
  }
  video.srcObject = stream;
  video.classList.toggle('mirror', facing === 'user');
  await video.play();
  $('camBox').hidden = false;
  $('camOpen').hidden = true;
  liveTimer = setInterval(liveTick, 120);
}
function stopCamera() {
  clearInterval(liveTimer);
  liveTimer = null;
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null;
  $('camBox').hidden = true;
  $('camOpen').hidden = false;
}
function liveTick() {
  if (!video.videoWidth) return;
  const w = video.videoWidth, h = video.videoHeight, s = Math.min(1, 480 / Math.max(w, h));
  const src = toSource(video, w * s, h * s, facing === 'user');
  const conv = convert([src]);
  draw(conv, 0, true);
}
$('camOpen').addEventListener('click', openCamera);
$('camClose').addEventListener('click', () => { stopCamera(); update(); });
$('camFlip').addEventListener('click', () => { facing = facing === 'user' ? 'environment' : 'user'; openCamera(); });
function shootOnce() {
  if (!video.videoWidth) return false;
  addSource(toSource(video, video.videoWidth, video.videoHeight, facing === 'user'));
  $('stage-flash')?.remove();
  const fl = document.createElement('div');
  fl.id = 'stage-flash';
  fl.className = 'flash';
  document.querySelector('.stage').append(fl);
  setTimeout(() => fl.remove(), 300);
  return true;
}
$('shoot').addEventListener('click', () => {
  if (!shootOnce()) return;
  if (!state.animMode) stopCamera();
  update();
});

// 連写: 3秒数えてから、N枚を一定間隔で撮る
let bursting = false;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
$('burst').addEventListener('click', async () => {
  if (bursting) { bursting = false; return; }
  const n = Math.max(2, Math.min(30, Math.round(+$('burstN').value || 4)));
  const gap = Math.max(100, Math.min(5000, (+$('burstGap').value || 0.5) * 1000));
  bursting = true;
  const btn = $('burst'), cd = $('countdown');
  btn.textContent = '■ やめる';
  cd.hidden = false;
  for (let c = 3; c > 0 && bursting; c--) { cd.textContent = c; await wait(1000); }
  for (let i = 0; i < n && bursting && stream; i++) {
    cd.textContent = `${i + 1} / ${n}`;
    shootOnce();
    if (i < n - 1) await wait(gap);
  }
  bursting = false;
  cd.hidden = true;
  btn.textContent = '▶ 3秒後に連写';
  // 撮ったコマを動きの速さそのままで見られるように
  if (state.anim === 'auto') state.delay = Math.round(gap / 50) * 50 || 50;
  syncInputs();
  update();
});

// ---------- 変換 ----------
const baseCache = {};
function basePalette() {
  const k = state.system ? 'sys' : 'std';
  return (baseCache[k] ||= buildPalette(allIndices(state.system)));
}
function outSize(srcs) {
  const W = state.W;
  const H = state.lock && srcs[0] ? Math.min(128, fitHeight(srcs[0].data.width, srcs[0].data.height, W)) : state.H;
  return { W, H };
}
function convert(srcs) {
  const { W, H } = outSize(srcs);
  const adj = { brightness: state.bright, contrast: state.contrast, saturation: state.sat };
  const rgbs = srcs.map((s) => adjust(resampleBox(s.data, coverRect(s.data.width, s.data.height, W, H), W, H), adj));
  const base = basePalette();
  const pal = state.colors >= ALL ? base : limitedPalette(rgbs, state.colors, base);
  const idx = rgbs.map((rgb) => mapToPalette(rgb, W, H, pal, { dither: state.dither }));
  return { idx, W, H };
}

let pending = false;
function update() {
  save();
  if (pending) return;
  pending = true;
  requestAnimationFrame(() => {
    pending = false;
    run();
  });
}

function run() {
  const has = frames.length > 0;
  $('empty').hidden = has || !!stream;
  $('preview').hidden = !has && !stream;
  const kadai = state.template === 'kadai';
  $('themeBox').hidden = !kadai;
  $('animOpts').hidden = !kadai && frames.length < 2;
  $('animSeg').hidden = kadai;
  $('delayRow').hidden = !kadai && state.anim !== 'auto';
  if (!has) {
    result = null;
    $('code').textContent = '';
    $('legend').innerHTML = '';
    $('info').textContent = '';
    clearInterval(animTimer);
    return;
  }
  result = convert(frames);
  const { W, H } = result;
  if (state.lock) $('h').value = H;

  const code = generateC({
    frames: result.idx, W, H,
    notation: state.notation, cell: state.cell, anim: state.anim, delayMs: state.delay,
    fileName: state.fileName, comment: state.comment,
    template: state.template, theme: state.theme,
  });
  $('code').textContent = code;
  const base = baseName();
  $('cmd').textContent = state.template === 'kadai'
    ? `cd kadai && gcc ${base}.c -o ${base} && ./${base}`
    : `gcc ${base}.c -o ${base} && ./${base}`;

  const used = assignMacros(result.idx, W, H);
  $('legend').innerHTML = used.slice(0, 80).map((m) => {
    const [r, g, b] = xtermRgb(m.index);
    const name = state.notation === 'macro' ? `<b>${m.name}</b>` : '';
    return `<span class="chip" title="${m.label}"><i style="background:rgb(${r},${g},${b})"></i>${name}${m.index}</span>`;
  }).join('') + (used.length > 80 ? `<span class="chip">…ほか${used.length - 80}色</span>` : '');

  const cols = W * (state.cell === 'number' ? 4 : 2);
  $('info').textContent = `横${W} × 縦${H}・${used.length}色${result.idx.length > 1 ? `・${result.idx.length}コマ` : ''}・ターミナルで横${cols}文字`;
  const warn = $('widthWarn');
  warn.hidden = cols <= 160;
  warn.textContent = `横${cols}文字になります。ターミナルの幅が足りないと絵がくずれるので、窓を広げるか文字を小さくしてください。`;

  shown = Math.min(shown, result.idx.length - 1);
  if (!stream) draw(result, shown);
  clearInterval(animTimer);
  if (result.idx.length > 1) {
    animTimer = setInterval(() => {
      if (stream) return;
      shown = (shown + 1) % result.idx.length;
      draw(result, shown);
      highlightFrame();
    }, state.anim === 'auto' ? state.delay : 600);
  }
  highlightFrame();
}

function draw(conv, k, live = false) {
  const cv = $('preview');
  cv.hidden = false;
  $('empty').hidden = true;
  const { W, H } = conv;
  const box = cv.parentElement.getBoundingClientRect();
  const cell = Math.max(2, Math.floor(Math.min((box.width - 24) / W, (Math.max(box.height, 320) - 24) / H, 40)));
  const dpr = window.devicePixelRatio || 1;
  cv.width = W * cell * dpr;
  cv.height = H * cell * dpr;
  cv.style.width = `${W * cell}px`;
  cv.style.height = `${H * cell}px`;
  const ctx = cv.getContext('2d');
  ctx.scale(dpr, dpr);
  const f = conv.idx[k];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [r, g, b] = xtermRgb(f[y * W + x]);
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(x * cell, y * cell, cell, cell);
  }
  if (state.grid && cell >= 6) {
    ctx.strokeStyle = 'rgba(0,0,0,.18)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 1; x < W; x++) { ctx.moveTo(x * cell + 0.5, 0); ctx.lineTo(x * cell + 0.5, H * cell); }
    for (let y = 1; y < H; y++) { ctx.moveTo(0, y * cell + 0.5); ctx.lineTo(W * cell, y * cell + 0.5); }
    ctx.stroke();
  }
  cv.classList.toggle('live', live);
}

// ---------- コマ一覧 ----------
function moveFrame(i, d) {
  const j = i + d;
  if (j < 0 || j >= frames.length) return;
  [frames[i], frames[j]] = [frames[j], frames[i]];
  renderFrames();
  update();
}
function renderFrames() {
  const box = $('frames');
  box.innerHTML = '';
  $('framesHead').hidden = !state.animMode || frames.length === 0;
  $('framesCount').textContent = `${frames.length}コマ${frames.length === 1 ? '（もう1枚以上足すと動きます）' : ''}`;
  if (frames.length < 2 && !state.animMode) return;
  frames.forEach((f, i) => {
    const el = document.createElement('div');
    el.className = 'frame';
    const t = document.createElement('img');
    t.src = f.canvas.toDataURL('image/jpeg', 0.6);
    t.alt = `${i + 1}コマ目`;
    const del = document.createElement('button');
    del.textContent = '×';
    del.title = 'このコマを消す';
    del.addEventListener('click', () => { frames.splice(i, 1); renderFrames(); update(); });
    const num = document.createElement('span');
    num.textContent = i + 1;
    const mv = document.createElement('div');
    mv.className = 'mv';
    for (const [label, d, title] of [['◀', -1, '前へ'], ['▶', 1, '後ろへ']]) {
      const b = document.createElement('button');
      b.textContent = label;
      b.title = title;
      b.disabled = (d < 0 && i === 0) || (d > 0 && i === frames.length - 1);
      b.addEventListener('click', () => moveFrame(i, d));
      mv.append(b);
    }
    el.append(t, num, del, mv);
    box.append(el);
  });
}
function highlightFrame() {
  [...$('frames').children].forEach((el, i) => el.classList.toggle('on', i === shown && frames.length > 1));
}

// ---------- 設定 ----------
const PRESETS = [8, 16, 24, 32, 48, 64, 96];
$('presets').innerHTML = PRESETS.map((n) => `<button data-n="${n}">${n}</button>`).join('');
$('presets').addEventListener('click', (e) => {
  const n = +e.target.dataset.n;
  if (!n) return;
  state.W = n;
  if (!state.lock) state.H = n;
  syncInputs();
  update();
});

const clampSize = (v) => Math.max(2, Math.min(128, Math.round(+v || 16)));
$('w').addEventListener('input', (e) => { state.W = clampSize(e.target.value); $('wRange').value = state.W; markPreset(); update(); });
$('wRange').addEventListener('input', (e) => { state.W = +e.target.value; $('w').value = state.W; markPreset(); update(); });
$('h').addEventListener('input', (e) => { state.H = clampSize(e.target.value); update(); });
$('w').addEventListener('change', syncInputs);
$('h').addEventListener('change', syncInputs);

const bindCheck = (id, key, after) => $(id).addEventListener('change', (e) => { state[key] = e.target.checked; after?.(); syncInputs(); update(); });
bindCheck('lock', 'lock');
bindCheck('dither', 'dither');
bindCheck('system', 'system');
bindCheck('comment', 'comment');
bindCheck('grid', 'grid');
function setAnimMode(on) {
  state.animMode = on;
  if (!on && frames.length > 1) frames = [frames[frames.length - 1]];
  syncInputs();
  renderFrames();
  update();
}
$('modeSeg').addEventListener('click', (e) => {
  const v = e.target.dataset.v;
  if (v) setAnimMode(v === 'anim');
});
$('clearFrames').addEventListener('click', () => { frames = []; renderFrames(); update(); });

const bindRange = (id, key, fmt = (v) => v) => $(id).addEventListener('input', (e) => { state[key] = +e.target.value; $(id + 'Out').textContent = fmt(state[key]); update(); });
const colorsFmt = (v) => (v >= ALL ? 'ぜんぶ' : `${v}色まで`);
bindRange('colors', 'colors', colorsFmt);
bindRange('bright', 'bright');
bindRange('contrast', 'contrast');
bindRange('sat', 'sat');
bindRange('delay', 'delay', (v) => `${v}ms`);
$('resetAdj').addEventListener('click', () => { state.bright = state.contrast = state.sat = 0; syncInputs(); update(); });

document.querySelectorAll('.seg[data-name]').forEach((seg) => {
  seg.addEventListener('click', (e) => {
    const v = e.target.dataset.v;
    if (!v) return;
    state[seg.dataset.name] = v;
    if (seg.dataset.name === 'template') {
      if (v === 'kadai' && (!state.fileName || state.fileName === 'dot.c')) state.fileName = 'kadai.c';
      if (v === 'plain' && state.fileName === 'kadai.c') state.fileName = 'dot.c';
    }
    syncInputs();
    update();
  });
});
$('theme').addEventListener('input', (e) => { state.theme = e.target.value; update(); });
$('fileName').addEventListener('input', (e) => { state.fileName = e.target.value; update(); });

function markPreset() {
  [...$('presets').children].forEach((b) => b.classList.toggle('on', +b.dataset.n === state.W));
}
function syncInputs() {
  $('w').value = state.W;
  $('wRange').value = state.W;
  $('h').value = state.H;
  $('h').disabled = state.lock;
  for (const k of ['lock', 'dither', 'system', 'comment', 'grid']) $(k).checked = state[k];
  [...$('modeSeg').children].forEach((b) => b.classList.toggle('on', (b.dataset.v === 'anim') === state.animMode));
  $('animHint').hidden = !state.animMode;
  $('burstBox').hidden = !state.animMode;
  $('colors').value = state.colors; $('colorsOut').textContent = colorsFmt(state.colors);
  for (const k of ['bright', 'contrast', 'sat']) { $(k).value = state[k]; $(k + 'Out').textContent = state[k]; }
  $('delay').value = state.delay; $('delayOut').textContent = `${state.delay}ms`;
  $('fileName').value = state.fileName;
  if ($('theme').value !== state.theme) $('theme').value = state.theme;
  document.querySelectorAll('.seg[data-name]').forEach((seg) => {
    [...seg.children].forEach((b) => b.classList.toggle('on', b.dataset.v === state[seg.dataset.name]));
  });
  markPreset();
}
function save() {
  const { grid, ...rest } = state;
  localStorage.setItem('dot-c', JSON.stringify({ ...rest, grid }));
}

function baseName() {
  return (state.fileName || 'dot').replace(/\.c$/i, '').replace(/[^A-Za-z0-9_\-]/g, '') || 'dot';
}

// ---------- 出力 ----------
$('copy').addEventListener('click', async () => {
  const text = $('code').textContent;
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const r = document.createRange(); r.selectNodeContents($('code'));
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    document.execCommand('copy');
  }
  flashBtn($('copy'), 'コピーしました');
});
$('save').addEventListener('click', () => {
  const text = $('code').textContent;
  if (!text) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/x-c' }));
  a.download = `${baseName()}.c`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
function flashBtn(btn, msg) {
  const old = btn.textContent;
  btn.textContent = msg;
  setTimeout(() => (btn.textContent = old), 1200);
}

window.addEventListener('resize', () => { if (result && !stream) draw(result, shown); });

syncInputs();
update();

// ヘッドレス検証用
window.__app = { state, setAnimMode, get frames() { return frames; }, get result() { return result; }, addSource, toSource, update };
