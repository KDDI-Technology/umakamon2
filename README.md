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
- `www/center/ui/controller-map.mjs` : 入力（コントローラー）ごとに、出す絵のセット（長崎の食べもの / 寿司）を決める表
- `www/wav/sushi/` : 寿司セットの音（RG の音素材からコピーした 32 音。一覧は `sounds.json`）
- `www/center/soundtest/` : 寿司セットの音の聞き比べページ
- `www/center/ui/bgm.mjs` / `bgm-image.mjs` / `bgm-player.mjs` : BGM。ゲーム開始の瞬間のカメラの映像から 64x64 の画像を作り、カウントダウンの間に曲を作るサーバー（rg-lite。既定 `http://localhost:3190`、`?rglite=<URL>` で変更）から曲データを受け取って、プレイ開始から 30 秒鳴らす。rg-lite が動いていないときは BGM 無しで進む。`?bgm` で開くと、もとにした画像を画面に出す
- `www/dependencies/rg/` : RG（TripArts Music）の player 一式のコピー。BGM を鳴らすのに使う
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
