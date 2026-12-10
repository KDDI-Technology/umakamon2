// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/vfx/fish.mjs) for umakamon2. Not modified.

// fish.mjs
//
// VFX「魚」。circleシーンの魚(animation-circle-worker.mjs が描いている)を出し入れする。自分では描かない。
// ?live のときは、circleシーンの魚はふだん隠れていて、このVFXを start すると画面の外から泳いで入ってくる。
// stop すると、ほかのVFXと同じようにフェードアウトして隠れる。?live でないときは、魚はこれまでどおり
// いつも出ている(VFXは使わない)。カレイドスコープには魚がいないので、何も起きない。
//
// ノブはホストの決まった働きのまま(大きさ・回転とランダムパン・透明度・スピード)。魚のレイヤー全体に掛かる。
// static layer のVFXの扱いは vfxHost.mjs を参照。VFXの書き方は sample.mjs を参照。

import { Container } from "../deps/pixi-v8-webworker.min.mjs";

export default class FishVfx {
  static layer = "fish";
  static singleton = true;   // 重ねない(もう一度出すと、前のものはすぐに消える。vfxHost.mjs を参照)
  constructor(ctx){
    this.ctx = ctx;
    this.container = new Container();   // 描くものは無い(ホストの決まりで持っておく)
  }
  async init(){
  }
  start(){
  }
  stop(){
  }
  update(dt){
  }
}
