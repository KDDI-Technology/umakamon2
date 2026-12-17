# umakamon2 デプロイ手順（開発者向け）

サーバーを用意して「ながさき　うまかもん2」を動かすまでの手順です。画面の操作は利用者向けの [操作説明](./README.md)、仕組みと設定の詳細は [設計メモ](./design.md) を参照ください。

## 前提

デプロイ環境へ下記をインストールしておいてください。

- git
- node.js

また、webへの公開の際には DNSや reverse proxy を別途設定ください。

## clone

```
git clone https://github.com/KDDI-Technology/umakamon2.git
```

## .env を編集

```
cd umakamon2
touch .env
```

`.env` を編集して保存します。
下記のように、`BASIC_USER` と `BASIC_PASS` を設定してください。

```
BASIC_USER=yourid
BASIC_PASS=yourpass
```

> `yourid` と `yourpass` を適当に設定してください。

プレイ動画の QR コードを来場者のスマホから開けるようにするには、`PUBLIC_URL` も設定します（例: `PUBLIC_URL=https://example.com`）。
そのほかの設定（動画の保存先と保存時間、ランキングの保存先、RG のファイルの取得先など）は、[設計メモ](./design.md) を参照ください。

## font配置

[kawaii手書き文字](https://font.spicy-sweet.com)を利用させて頂いております。
`/www/libs/font.spicy-sweet.com/` に、上記配布サイトからダウンロードしたフォント（`KTEGAKI.ttf`）を配置してご利用ください。

## 起動

```
cd umakamon2
npm install
npm start
```

これで、`localhost:3180` に起動します。
適宜、DNSや reverse proxy で接続してください。

## BGM 生成機能

BGM は、[TripArts Music](https://mz4u.net)が提供する楽曲生成API「rg-lite」 を組み込んでいます。既定では `https://rglite.mz4u.net` に接続します。
rg-lite のURL変更には、クエリパラメータにrg-lite のURLを指定して起動するオプションを用意しています。
`?rglite=<new rg-lite URL>` のように指定してください。

rg-lite につながらないときは、BGM 無しでゲームが進みます（リズムのボーナスと背景の VFX も出ません）。

## 機器をつなぐとき

操作説明の「準備」にある機器のほかを使うときは、アプリの修正が必要です（コントローラーごとの絵のセットは `www/center/ui/controller-map.mjs`。詳しくは [設計メモ](./design.md)）。
