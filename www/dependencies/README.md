# dependencies

外部からコピーしたファイルの置き場所です。ここにあるファイルは本リポジトリで作成したものではありません。

| ファイル | 出どころ | ライセンス・著作権 |
| --- | --- | --- |
| `pixi-v8-webworker.min.mjs` | [PixiJS](https://pixijs.com) v8.6.6 の Web Worker 用ビルド（無改変） | MIT License (PixiJS) |
| `rg/audios/` `rg/deps/` | RG（TripArts Music、`ommf2024/2026/libs/`）の player と、それが読み込む音源・worklet・wasm（先頭の 2 行のコメントだけ追加。それ以外は無改変。ただし `audios/player.mjs` は 2か所足してある。`umakamon2:` で検索） | (C)2026 D.F.Mac. @TripArts Music |
| `rg/vfx/vfxHost.mjs` `rg/vfx/vfxController.mjs` `rg/vfx/sample.mjs` | RG（TripArts Music、`ommf2024/2026/libs/vfx/`）の VFX のホスト・操作役・ひな形（先頭の 2 行のコメントだけ追加。それ以外は無改変）。ふだんはサーバーが RG から取ってきたものを配り、ここにあるのは取れなかったときの予備（リポジトリの README の「RG の VFX」） | (C)2026 D.F.Mac. @TripArts Music |
| `rg/vfx/vfxList.mjs` | RG の同名のファイルと同じ形。載せる VFX の表は、このアプリのもの | (C)2026 D.F.Mac. @TripArts Music |
| `rg/deps/pixi-v8-webworker.min.mjs` | このアプリで作った。RG の VFX が読む場所から、本体の Pixi を出し直すだけ | KDDI Technology |
| `qrcode-generator.js` | [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) 1.x の `qrcode.js`（無改変）。プレイ動画の QR コードを作る | MIT (Copyright (c) 2009 Kazuhiko Arase) |

RG（TripArts Music）からコピーしたファイルを置く場合は、ファイルの先頭に `(C)2026 D.F.Mac. @TripArts Music` と記載します。

