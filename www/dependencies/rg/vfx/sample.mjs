// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/vfx/sample.mjs) for umakamon2. Not modified.

// sample.mjs
//
// VFXのひな形(動作確認用)。脈打つ輪と、その周りを回る点。
// VFXは1ファイル1クラスで、vfxHost.mjs (workerの中)から次のように呼ばれる。
//
//   constructor(ctx)  ctx = {app, width, height, baseURL, number, level}
//                     app=PixiのApplication、width/height=画面の大きさ(CSSピクセル)、
//                     baseURL=アプリのページのURL(画像の相対パスの解決用)、number=VFXの番号、
//                     level()=いまの出力レベル(音の大きさ。直近のピーク、だいたい0〜0.5。分からなければ null)
//   container         描画するものを入れるContainer。原点(0,0)が画面の中央(randomPosition のときはランダムな位置)になる。
//                     大きさ・回転・透明度はホストがこの外側で掛けるので、VFX側では扱わない。
//   async init()      画像の読み込みや部品の生成。インスタンスごとに1回だけ呼ばれる。
//   start()           表示の開始。アニメーションを最初から始める。
//   release()         Note Off が来たとき(無くてもよい)。ここからホストが約8秒かけてフェードアウトする。
//                     その間も update() は呼ばれ続ける。
//   stop()            表示の終了(フェードアウトが済んで、ホストが非表示にする)。後始末があればここで。
//   update(dt)        毎フレーム。dt=前のフレームからの秒数(スピードのノブが掛かった後の値)。
//   resize(w, h)      画面の大きさが変わったとき(無くてもよい)。
//   tick(step, count) 曲の16分ごと(無くてもよい)。step=16分カウンタ、count=前回から進んだ数。
//                     update(dt) の直前に呼ばれる。曲に合わせて動かしたいときに使う。
//   hit(name, vel, count)  ドラムが鳴ったとき(無くてもよい)。name="kick"/"snare"/"hat"/"other"、vel=強さ(0〜1くらい)、
//                     count=前のフレームから鳴った回数。発音と同じタイミング(拍時計のworkletが数える)。update(dt) の直前に呼ばれる。
//                     SABが使えない環境では呼ばれない。
//   static knobs      ノブ(エンコーダ)の働きを差し替えるとき(無くてもよい)。{ノブの番号(0〜3): {name, initial}}。
//                     例: static knobs = {1: {name: "radius", initial: 64}};
//                     書いたノブは、ホストの決まった働き(0=大きさ 1=回転とパン 2=透明度 3=スピード)をやめて、
//                     値がそのまま setKnob() に届く。書かなかったノブは決まった働きのまま。
//                     {name, initial, keep: true} と書くと、そのノブは決まった働きをしたまま、値も setKnob() に届く
//                     (例: testOrbit.mjs。ノブ2で位置と回転を変えながら、回すたびに見た目も変える)。
//   setKnob(index, value)  差し替えたノブの値(0〜127)。start() の直後に initial で1回呼ばれ、あとは回すたびに呼ばれる。
//   static layer      レイヤーの名前を書くと、自分では描かず、シーンが描いているレイヤーを操作するVFXになる。
//                     "main" = シーンの絵(カレイドスコープは全体、circleは背景の画像)、"fish" = circleの魚、"circle" = circleの円。
//                     大きさ・回転・パンなどはホストがそのレイヤーに掛ける。scene.mjs / fish.mjs と vfxHost.mjs を参照。
//   static randomPosition  true にすると、start のたびに画面内のランダムな位置に出る(無ければ画面の中央)。
//                     例: static randomPosition = true;
//   static singleton  true にすると重ねない。start のたびに、その番号の前の再生(フェードアウト中のものも)をすぐに消す。
//                     例: ripple.mjs、news.mjs
//   underFilter       インスタンスにPixiのフィルタを置くと、そのVFXより下にあるもの(シーンの絵と、先に始めたVFX)だけに掛かる
//                     (後から始めたVFXには掛からない)。効かせないときは null。例: ripple.mjs(水紋)。
//                     画面全体(すべてのVFX)に掛けるときは stageFilter。例: mono.mjs(モノクロ)。vfxHost.mjs を参照
//   setData(data)     アプリから vfxController.setData(番号, data) で渡されたデータ(無くてもよい)。
//
// 同じVFXを重ねて出せるように、ホストはこのクラスのインスタンスをいくつも作る(1つのVFXにつき最大16個)。
// インスタンスは使い回すので、start() では必ず最初の状態へ戻すこと。状態はインスタンス(this)に持ち、
// モジュールの変数には持たない(画像などの読み込んだ素材を共有するのはよい)。
//
// Pixiは各workerと同じビルド(pixi-v8-webworker.min.mjs)を読む。別インスタンスにはならない。

import { Container, Graphics } from "../deps/pixi-v8-webworker.min.mjs";

const DOTS = 8;

export default class SampleVfx {
  static randomPosition = true;   // start のたびに画面内のランダムな位置に出す
  constructor(ctx){
    this.ctx = ctx;
    this.container = new Container();
    this.ring = null;
    this.dots = null;
    this.t = 0;
  }
  async init(){
    this.ring = new Graphics();
    this.ring.circle(0, 0, 100).stroke({width: 10, color: 0xFFFFFF});
    this.container.addChild(this.ring);
    this.dots = new Container();
    for(let cnt = 0; cnt < DOTS; cnt++){
      let a = (cnt / DOTS) * Math.PI * 2;
      let dot = new Graphics();
      dot.circle(Math.cos(a) * 150, Math.sin(a) * 150, 12).fill({color: (cnt == 0)? 0xFF0080 : 0x00B3FF});
      this.dots.addChild(dot);
    }
    this.container.addChild(this.dots);
    this.resize(this.ctx.width, this.ctx.height);
  }
  start(){
    this.t = 0;
  }
  stop(){
  }
  update(dt){
    this.t += dt;
    this.ring.scale.set(1 + 0.15 * Math.sin(this.t * Math.PI * 2));  // 1秒に1回脈打つ
    this.dots.rotation = this.t * Math.PI * 0.5;                     // 4秒で1周
  }
  resize(w, h){
    // 画面の短い辺の半分くらいに収まる大きさにする
    this.container.scale.set(Math.min(w, h) / 500);
  }
}
