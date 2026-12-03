// RGB → ざっくりした日本語の色名と、#define に使う記号の候補
export function colorNameJa(r, g, b) {
  const R = r / 255, G = g / 255, B = b / 255;
  const max = Math.max(R, G, B), min = Math.min(R, G, B);
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d) {
    if (max === R) h = 60 * (((G - B) / d) % 6);
    else if (max === G) h = 60 * ((B - R) / d + 2);
    else h = 60 * ((R - G) / d + 4);
    if (h < 0) h += 360;
  }
  if (l < 0.1) return '黒';
  if (s < 0.15 || d < 0.08) {
    if (l > 0.9) return '白';
    return l < 0.4 ? 'こい灰色' : l > 0.7 ? 'うすい灰色' : '灰色';
  }
  let base;
  if (h < 15 || h >= 340) base = '赤';
  else if (h < 40) base = l < 0.4 ? '茶色' : 'オレンジ';
  else if (h < 68) base = l < 0.35 ? '茶色' : '黄色';
  else if (h < 95) base = '黄緑';
  else if (h < 165) base = '緑';
  else if (h < 200) base = l < 0.35 ? '青緑' : '水色';
  else if (h < 250) base = l < 0.3 ? '紺' : '青';
  else if (h < 290) base = '紫';
  else base = 'ピンク';
  if (base === '紺' || base === '茶色') return base;
  if (l < 0.3) return 'こい' + base;
  if (l > 0.75 && base !== '水色') return 'うすい' + base;
  return base;
}

const PREF = {
  黒: ['K'], 白: ['W'], 灰色: ['S', 'H'], 赤: ['R'], オレンジ: ['O'], 茶色: ['C', 'T'], 黄色: ['Y'],
  黄緑: ['L'], 緑: ['G'], 青緑: ['E', 'A'], 水色: ['M', 'A'], 青: ['B', 'U'], 紺: ['N'], 紫: ['V', 'P'], ピンク: ['P', 'Q'],
};

/** 色名から記号の候補（こい○○ なら D を先に試す） */
export function letterCandidates(name) {
  const base = name.replace(/^(こい|うすい)/, '');
  const list = [...(PREF[base] || [])];
  if (name.startsWith('こい')) list.unshift('D');
  if (name.startsWith('うすい')) list.push('U', 'I');
  return list;
}
