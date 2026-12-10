// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/vfx/scene.mjs) for umakamon2. Not modified.

// scene.mjs
//
// VFX「シーン」。自分では何も描かず、いま出ているシーン(Mode)の絵そのものを変える。
//   カレイドスコープ … シーン全体
//   circle           … 背景の画像(回っている、ぼけた元画像)だけ。魚と円は変えない
// 変える対象は、各シーンのworkerが VfxHost に渡すレイヤー "main"(opts.layers.main)。
//
// ノブ:
//   ノブ1(番号0) 大きさ           … ホストの決まった働き(シーンに掛かる。画面の中央が軸)
//   ノブ2(番号1) 回転とランダムパン … ホストの決まった働き(シーンに掛かる)
//   ノブ3(番号2) brightness       … 明るさ。0で真っ黒、127でいまの表示のまま(差し替え)。初期値は0(真っ黒)
//
// ?live のときは、シーンの絵はふだん真っ黒(表示なし)で、このVFXを start してノブ3を回すと見えてくる。
// stop すると、フェードアウト(8秒)で真っ黒へ戻る。?live でないときは、ふだんはそのまま見えている。
//   ノブ4(番号3) none             … 働きなし(スピードは変えられない。差し替えて何もしない)
//
// static layer のVFXの扱い(大きさ・回転・パン・明るさの掛け方、フェードアウト、重なり)は vfxHost.mjs を参照。
// ホストは、このクラスの brightness(0〜1)を毎フレーム読んで、シーンの上の黒い板の濃さにする。
// VFXの書き方は sample.mjs を参照。

import { Container } from "../deps/pixi-v8-webworker.min.mjs";

export default class SceneVfx {
  static layer = "main";
  static knobs = {
    2: {name: "brightness", initial: 0},     // 明るさ(0で真っ黒、127でそのまま)
    3: {name: "none", initial: 64}           // 働きなし
  };
  constructor(ctx){
    this.ctx = ctx;
    this.container = new Container();   // 描くものは無い(ホストの決まりで持っておく)
    this.brightness = 1;
  }
  async init(){
  }
  setKnob(index, value){
    if(index == 2) this.brightness = value / 127;
    // ノブ4(番号3)は何もしない
  }
  start(){
    this.brightness = 0;
  }
  stop(){
    this.brightness = 1;
  }
  update(dt){
  }
}
