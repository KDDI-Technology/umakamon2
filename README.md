# umakamon2

![umakamon2](./www/img/umakamon-logo.png)

フィジカルWebアプリ「ながさき　うまかもん2」の開発用リポジトリです。

[ながさき　うまかもん](https://github.com/KDDI-Technology/umakamon-app) をベースにしています。

## 起動

```
npm install
npm start
```

`localhost:3180` で起動します。`.env` に `BASIC_USER` と `BASIC_PASS` を設定してください（`/center` の basic 認証に使います）。

- `localhost:3180/center` : 展示用のフィジカル Web アプリ
- `localhost:3180/app` : スマホ向けのゲストアプリ
- `localhost:3180/movie/?id=<ID>` : プレイ動画の再生・保存のページ（center の QR コードから開く）

フォントの配置が別に必要です（[デプロイ手順](./doc/deploy.md)）。

## ドキュメント

利用者向け（展示員・遊ぶ方）

- [操作説明](./doc/README.md) : 画面の流れ、キー操作、接続の表示、ゲストアプリ、プレイ動画のページ

開発者向け

- [デプロイ手順](./doc/deploy.md) : clone、`.env`、フォント、起動、BGM のサーバー（rg-lite）
- [設計メモ](./doc/design.md) : 構成、プレイ動画、RG の VFX と RG から読むもの、ランキングの保存、缶の遅延、`.env` の項目

## ライセンス

MIT

リソースの一部は下記サイト提供のものを利用しています。
ご利用の際は配布元のライセンスをご確認ください。

### 利用させていただいたリソース提供サイト（敬称略）
- 食材・太鼓セットのイラスト→[かわいいフリー素材集 いらすとや](https://www.irasutoya.com)
- 寿司のイラスト→[すしアプリ](https://github.com/KDDI-Technology/sushi-app2026) のメンバー制作（オリジナル）
- 背景画像→[長崎県観光連盟](https://www.nagasaki-tabinet.com)、[TripArts Music](https://mz4u.net)
- 効果音(笛の音)→[Springin](https://www.springin.org/sound-stock)
- 効果音(声)→[Web版 VoiceVox](https://www.voicevox.su-shiki.com)
- 効果音(上記以外)→[TripArts Music](https://mz4u.net)
- VFX→[TripArts Music](https://mz4u.net)
- 生成BGM→[TripArts Music](https://mz4u.net)
