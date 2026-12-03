# ドットC

写真やカメラの画像を、ターミナルに表示できる **C言語のドット絵コード** に変換するサイト。

https://dot-c-code.vercel.app

- 画像をえらぶ / ドラッグ＆ドロップ / 貼り付け / カメラで撮る
- 横・縦のドット数は 2〜128 で自由に（縦を写真の比率に合わせることも）
- 色の数をしぼる（k-means）、ディザ、明るさ・コントラスト・あざやかさ
- 出力の書き方
  - 色の名前（`#define _ 159` / `K 233` …、背景は `_`）か、数字そのまま
  - 四角（`"\e[48;5;%dm  \e[0m"`）か、番号も表示（`%3d`）
  - コマを足すとアニメ（`dot[N][H][W]`、Enter で次へ／`usleep` で自動）
  - 曲つき（課題の `kadai.c` の形）：テーマ曲の MML（[ふしMML](https://fushi-mml.vercel.app) の出力をそのまま貼れる）を `mml_to_wav` で鳴らしながら、キャラが自動で動く。`#include "../mml/mml_lib.h"`、`FRAMES` / `LOOPS` / `SPEED` つき。色の名前は mml_lib.h の `SR` `PI` `UC` と重ならないようにしてある
- 色は xterm 256 色の 16〜255 番（0〜15 は端末の設定で変わるので既定では使わない）

```sh
gcc dot.c -o dot && ./dot
```

画像はブラウザの中だけで処理し、どこにも送りません。

## 開発

```sh
pnpm install
pnpm dev     # http://localhost:6040
pnpm test    # 出力した C を gcc -Wall -Werror でコンパイル・実行して確かめるテストを含む
```
