# umakamon2

「ながさき　うまかもん2」の開発用リポジトリです。

[ながさき　うまかもん](https://github.com/KDDI-Technology/umakamon-app) をベースにしています。

## 起動

```
npm install
npm start
```

`localhost:3180` で起動します。`.env` に `BASIC_USER` と `BASIC_PASS` を設定してください（`/center` の basic 認証に使います）。
フォントの配置など、そのほかの手順は [操作説明](./doc) を参照ください。

- `localhost:3180/center` : 展示用のフィジカル Web アプリ
- `localhost:3180/app` : スマホ向けのゲストアプリ

## 構成（描画）

描画は center・guest とも Web Worker 上の OffscreenCanvas（Pixi.js v8）で行います。

- `www/center/ui/animation-center.mjs` : メインスレッド側のプロキシ（canvas を作って Worker へ渡す）
- `www/center/ui/animation-center-worker.mjs` : Worker 側の描画
- `www/center/ui/game.mjs` : ゲームの進行（状態・得点・時間・声）。メインスレッド
- `www/center/ui/chicken.mjs` : チキンコントローラー（Web MIDI）。メインスレッド
- `www/center/ui/ui-ranking-center.mjs` : ランキングのデータ取得。表は canvas の中に描きます（録画に入るように）
- `www/app/ui/animation-guest.mjs` / `animation-guest-worker.mjs` : guest のプロキシと Worker 側の描画
- `www/center/ui/controller-map.mjs` : 入力（コントローラー）ごとに、出す絵のセット（長崎の食べもの / 寿司）と、絵を出す場所（`controllerZone`）を決める表
- 押したときの絵（`animation-center-worker.mjs` の「押したときの絵」）: 押すたびに、集中線と絵を 1組、そのコントローラーの場所に出す。場所は左から ファミコンのコントローラー / カステラ / 寿司（ピエゾ） / 1ボタン で、場所の中の位置は乱数（となりの場所とは重なる。`ZONE_*`）。前の組は消さずに、後から出した組を上に重ねる（後勝ち）。集中線も絵も約 1秒（`LINES_MS` / `HIT_MS`）で消える。チキンは画面の中央
- `www/center/ui/piezo-score.mjs` : ピエゾのコントローラー（mi:muz piezo、寿司）の得点表。ベロシティ 1〜127 ごとの得点をそのまま加点する。1〜39 はプラスで 36 がいちばん高い（950点。カステラの、いちばん強く叩いたときの平均 1911点の半分ほど）、40〜127 は強く叩きすぎでマイナス（-950〜-1900）。境目は 2026-12-16 に実機で測ったベロシティ（ファームウェアを直したあとの連打で、中央値 9、90% 点 21、最大 41）に合わせた。形は `POINTS`、全体の高さは `SCALE` で変える
- カステラ（旧スポンジ。寿司のピエゾもスポンジを使うので、こう呼ぶ）の得点（`www/center/index.html` の `onSponge`）: ベロシティ 39 まではプラス、40 からはマイナスで、ベロシティ × 乱数 0〜49 に、プラスは 2（`SPONGE_SCALE`）、マイナスは 0.5（`SPONGE_MINUS_SCALE`）をかける。プラスは最高 3822点、マイナスは最大 約 -3111点。長崎の出し物なので、うまく使えばカステラが有利になるようにしている。画面左下の接続の表示は「カス接」
- `www/libs/version.mjs` : アプリのバージョン（いまは 0.8.0）。center と app の右下に出す（app では、スタートを押したら消す）。上げるときは `package.json` の version も合わせる
- `www/libs/mimuz-piezo.mjs` : ピエゾのコントローラーのドライバ（mi:muz piezo のプロジェクトの `web/www/drivers/mimuz-piezo.mjs` をそのまま複製）。何台つないでも寿司の絵になり、倍々ボーナスは台ごとに数える。接続は画面左下の「寿司接」に出る
- `www/wav/sushi/` : 寿司セットの音（RG の音素材からコピーした 32 音。一覧は `sounds.json`）
- `www/center/soundtest/` : 寿司セットの音の聞き比べページ
- `www/center/ui/bgm.mjs` / `bgm-image.mjs` / `bgm-player.mjs` : BGM。ゲーム開始の瞬間のカメラの映像から 64x64 の画像を作り、カウントダウンの間に曲を作るサーバー（rg-lite。既定 `https://rglite.mz4u.net`、`?rglite=<URL>` で変更。手元の rg-lite を使うなら `?rglite=http://localhost:3190`）から曲データを受け取って、プレイ開始から 30 秒鳴らす。rg-lite が動いていないときは BGM 無しで進む。`?bgm` で開くと、もとにした画像を画面に出す
- `www/center/ui/bgm-bassfx.mjs` : BGM のベースに掛けるフィルターワーク（歪み → レゾナンスのあるローパス）。曲ごとの 16ステップの型で、音の頭で開閉し、伸ばす音は 16分ごとに動かす。アクセント（強い音と、型で決めた step）では、頭の一瞬だけレゾナンスを大きく上げる。`?bassfx=0` で外せる（聞き比べ用）
- リズムにちょうど合ったとき（`www/center/index.html` の `justCheck`）: プレイ中に、BGM の拍（4分音符）の前後 7% 以内でコントローラーを押すと、食べものの絵の代わりに曲のもとにした画像（丸く切り抜いたもの）を出し、放射の線を 16〜24本に増やし、得点を 5倍にして、加点の文字を倍の大きさで出す。同じコントローラーで続けて合うと倍率が倍々になり（10倍、20倍 … 160倍まで。続けた回数はコントローラーごとに数えるので、ほかの人の入力では途切れない。カステラとピエゾは台ごと、キーボードはキーごと。ゲストのスマホは対象外）、その間は放射の線を透けない 48本にして画面を埋め、加点の文字をさらに倍にする。`?just=1` で、いつ押しても合ったことにする（確認用）
- 拍の表示（`animation-center-worker.mjs`）: 曲が鳴っている間、画面の下の中央に曲の BPM と 4つの丸を出す。拍（4分音符）ごとに、光る丸が左から右へ進む（小節の頭が左端）
- `www/center/ui/bg-vfx.mjs` : 背景の VFX（ワーカーの中で動く）。曲が鳴っている間だけ、背景画像を 1枚のシェーダーで描き直す。拍ごとに拡大（約 2倍、1.0倍以上）・フォーカスの移動・回転、長さも中身も乱数で決めた区間（1〜8拍）ごとにタイリング・白黒・ASCII・ドットを切り替える（効果なしの区間も混ざる）。分割が細かくなっていく区間（鏡写しのタイルは 16分割まで、ただのタイルは 32 か 64分割までで、タイルごとに明るさが変わる）、16分ごとに 4回続けて変わるところ、1フレームだけの差し込み（反転など）もある。拍の位置は `bgm.clock()` を 250ms ごとにワーカーへ送る。`?vfx=0` で外す、`?vfx=ascii`（`dot` / `gray` / `tile` / `fine` / `mosaic` / `plain`）で効果を 1つに固定
- `www/center/ui/recorder.mjs` / `movie.mjs` : プレイの録画。カウントダウンの頭からランキングの表示 3 秒までを、canvas の絵とゲームの音（BGM を含む）で mp4 に録り、サーバーへ送る。ランキングと一緒に、再生ページの QR コードを出す
- `www/movie/` : プレイ動画の再生・保存のページ（`/movie/?id=<ID>`。認証なし。ID は推測できない乱数）
- `www/dependencies/rg/` : RG（TripArts Music）の player 一式と VFX のコピー（無改変）。ふだんはサーバーが RG から取ってきたものを配り、ここにあるのは予備（下の「RG から読むもの」）
- `www/pusher/wav/colab` : RG の player が読む場所。`www/wav/colab` へのシンボリックリンク
- `www/dependencies/` : 外部からコピーしたファイル

`localhost:3180/center/?fps` で開くと、Worker の描画フレームレートをコンソールに出します。

## ライセンス

MIT

リソースの一部は下記サイト提供のものを利用しています。
ご利用の際は配布元のライセンスをご確認ください。

### 利用させていただいたリソース提供サイト（敬称略）
- 食材のイラスト→[かわいいフリー素材集 いらすとや](https://www.irasutoya.com)
- 寿司のイラスト→[すしアプリ](https://github.com/KDDI-Technology/sushi-app2026) のメンバー制作（オリジナル）
- 背景画像→[長崎県観光連盟](https://www.nagasaki-tabinet.com)
- 効果音(笛の音)→[Springin](https://www.springin.org/sound-stock)
- 効果音(声)→[Web版 VoiceVox](https://www.voicevox.su-shiki.com)
- 効果音(上記以外)→[TripArts Music](https://mz4u.net)

## プレイ動画

center が録った動画は、サーバーの `movies/`（git の管理外）に `<ID>.mp4` で保存します。

`.env` で変えられる設定:

| 名前 | 既定 | 内容 |
|---|---|---|
| `PUBLIC_URL` | （center を開いている URL の先頭） | QR コードに入れる URL の先頭。来場者のスマホから届く URL（例: `https://example.com`）にする |
| `MOVIE_DIR` | `./movies` | 動画の保存先 |
| `MOVIE_KEEP_HOURS` | `24` | これより古い動画は自動で消す（10 分ごとに確認） |
| `PORT` | `3180` | サーバーのポート |
| `RG_SRC` | `https://capp.mz4u.net/libs2026` | RG のファイルを取ってくる先（「RG から読むもの」） |

- 動画の受け取り（`PUT /center/api/movie/<ID>`）は BASIC 認証の内側、再生ページと動画の配信（`/movie/`、`/movie/file/<ID>`）は認証なしです。
- 録画できない環境（`MediaRecorder` が mp4 にも webm にも対応していない）では、録画も QR コードも出ません。

## RG の VFX

RG（TripArts Music）で作った VFX を、書き換えずに取り込めるようにしてあります。RG と同じホスト（`vfxHost.mjs`）と操作役（`vfxController.mjs`）を `www/dependencies/rg/vfx/` に置き、描画のワーカーに載せています。VFX の書き方の決まり（1 ファイル 1 クラス。`constructor(ctx)` / `container` / `init` / `start` / `stop` / `update(dt)` / `tick` など）は、`www/dependencies/rg/vfx/sample.mjs` の先頭のコメントのとおりで、RG と同じです。

VFX のファイルは、サーバーが RG から取ってきて配ります（下の「RG から読むもの」）。RG 側で VFX を足したり直したりすれば、こちらは何もしなくても読み込まれます。

どの VFX を使うかは、`www/center/ui/rgvfx-config.mjs` で決めます。合うもの・合わないものがあるので、RG の表（`vfxList.mjs`）のうち、ここに書いたものだけを読み込みます。書いていない VFX は読み込みません（RG 側で VFX が増えても、ここに足すまでは何も変わりません）。

| 設定 | 内容 |
|---|---|
| `RGVFX_USE` | 読み込む VFX（使えるようにするもの） |
| `RGVFX_SONG` | 曲が鳴っている間に出す VFX（ここに書いたものは、`RGVFX_USE` に無くても読み込む） |

- 書くのは、RG の表の番号か、ファイル名です。例: `["rings.mjs", "particles.mjs", 12]`。ファイル名のほうが、RG 側で番号が付け替わっても同じ VFX を指します。
- どちらも空（いまの設定）なら、RG の VFX は 1 つも読み込みません。
- 試すとき: `?rgvfx=5` や `?rgvfx=rings.mjs,12` を付けて center を開くと、設定に無くても、その VFX を読み込んで曲の間に出します。`?rgvfx=all` は、RG の表の VFX を全部読み込みます（出すものは `RGVFX_SONG` のまま）。
- 読み込んだ番号と出す番号は、コンソールの `rgvfx: loaded [...] show [...]` に出ます。

このアプリでの扱い:

- VFX は、背景のすぐ上、集中線・食べもの・得点・ランキングの下に出ます。画面全体のフィルタ（`stageFilter`。例: RG の `mono.mjs`）も、背景と VFX にだけ掛かります。
- 曲が始まると `start`、曲が止まるとすぐに消します（RG と同じ）。
- `static layer = "main"` の VFX（RG の `scene.mjs` など）は、背景を操作します。RG の `"fish"` と `"circle"` のレイヤーはありません（その VFX は何もしません）。
- `tick(step, count)` には、曲の 16 分のカウンタが届きます。
- **届かないもの**: 出力レベル（`ctx.level()` は `null`）と、ドラムの合図（`hit()` は呼ばれません）。RG ではどちらも拍時計の SharedArrayBuffer から読みますが、このアプリではそれを使える設定（cross-origin isolation）にしていません。
- ノブは `vfxController` の `setKnob(index, value)` で動かせますが、つないでいるコントローラーはありません（初期値のまま出ます）。
- RG の VFX は `../deps/pixi-v8-webworker.min.mjs` を読みます。`www/dependencies/rg/deps/pixi-v8-webworker.min.mjs` が、本体の Pixi を出し直しています（Pixi は 1 つのまま）。
- 背景の VFX（`www/center/ui/bg-vfx.mjs`。拡大・タイル・ASCII など）は、このアプリのもので、RG の決まりには沿っていません。RG の VFX とは別に動き、重ねて出せます。

## RG から読むもの

RG（TripArts Music）にあるファイルは、コピーを持ち歩かず、RG から読みます。`/dependencies/rg/` のファイルを、サーバー（`app.mjs`）が RG の公開先から取ってきて配ります。

| 場所 | 中身 |
|---|---|
| `/dependencies/rg/audios/` | BGM を鳴らす player と、音源・worklet・wasm |
| `/dependencies/rg/vfx/` | VFX のホスト・操作役・表・各 VFX と、そのデータ |
| `/dependencies/rg/deps/pomidi.mjs` | MIDI の読み書き |

取ってくる先は、`.env` の `RG_SRC` で決めます。

| `RG_SRC` | 動き |
|---|---|
| （書かない） | `https://capp.mz4u.net/libs2026`（RG の公開している libs フォルダ）から取る |
| URL | その URL から取る |
| フォルダの場所（例: `/home/xxx/ommf2024/2026/libs`） | サーバーの中のそのフォルダから配る（RG を clone してある場合） |
| `off` | 取りに行かない。このリポジトリのコピーだけを使う |

- 取ったものは 5 分のあいだ覚えておきます。RG の更新は、5 分以内に、center を再読み込みしたときに反映されます（サーバーを再起動すれば、すぐに反映されます）。
- RG から取れなかったファイルは、前に取ったものがあればそれを、無ければこのリポジトリのコピー（`www/dependencies/rg/`。無改変の RG のファイル）を配ります。
- ブラウザーから RG を直接読まずにサーバーを通すのは、Pixi を 1 つにそろえるため（`/dependencies/rg/deps/pixi-v8-webworker.min.mjs` だけは、このアプリのファイルを配ります）と、worklet・wasm を同じオリジンから読むためです。
- **展示の間は固定したいとき**は `RG_SRC=off` にします。RG 側の更新が、試す前に展示へ出るのを防げます。

RG から読まないもの:

- 曲を作る部分は rg-lite（別のサーバー）です。
- `www/libs/` と `www/app/` にある同じ名前のファイル（`posmp2.mjs`、`colabPlayer.mjs` など）は、もとの「ながさき うまかもん」から引き継いだもので、RG のものとは中身が違います。
- 背景の VFX（`bg-vfx.mjs`）と、ベースのフィルターワーク（`bgm-bassfx.mjs`）は、このアプリのものです。

player は RG のものを書き換えずに使います。このアプリだけの処理（ベースの伸ばす音と、1 音ごとの通知）は、`www/center/ui/bgm-player.mjs` の `_bassHook()` が、ベースの音源の外側から掛けています。player の中の値（`cnt`、`_schedNextTime`、`swing`、`s[nowSeqIdx].seq`）を読んでいるので、RG 側でここが変わったら合わせます。

## ランキングの保存とリセット

ランキング（center の得点トップ10、ゲストの得点と過去30分のランキング、ゲストの登録）は、サーバーの `data/ranking.json`（git の管理外。`.env` の `RANK_FILE` で変えられます）に書きます。サーバーを再起動すると、ここから読み戻します。

- center の得点は、上位 100 件だけを残します（`app.mjs` の `RANK_KEEP`）。あふれたぶんは、得点ごとの件数だけを残します（100 位より下の順位を正しく出すため）。
- 変わってから約 1 秒後に書きます。`SIGINT` / `SIGTERM` で止めるときは、まだ書いていないぶんを書いてから止まります。
- ゲストの過去30分のランキングは、止まっていた間に 30分を過ぎたぶんを、読み戻すときに捨てます。
- ファイルが壊れていたら、`ranking.json.broken-<時刻>` に名前を変えて残し、空で始めます。

消すのは、リセットを頼んだときだけです。center の画面で `Shift+p` を押すとダイアログが出て、「はい」でリセットします（`Esc` か「いいえ」でやめる）。

- 消えるもの: center の得点、ゲストの得点と過去30分のランキング、ゲストの登録（名前とアイコン）。そのときつないでいるゲストの登録だけは、得点を 0 にして残します（スマホを開いたまま続けて使えるように）。
- 消す前の内容は、`data/ranking-before-reset-<日時>.json` に残します（自動では消しません）。
- リセットの依頼（`POST /center/api/ranking/reset`）は BASIC 認証の内側です。

## 缶の遅延（缶遅延）

缶を叩く合図（MIDI）は、スピーカーから出る音（WebAudio）より早く届きます。center の画面で `s` を押すと 10ms ずつ合図を遅らせ、`Shift+s` で 10ms ずつ戻します（0〜400ms）。いまの値は画面左の「缶遅延」に出ます。値はその端末のブラウザーに保存します。
