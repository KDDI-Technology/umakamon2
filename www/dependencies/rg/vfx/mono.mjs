// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/vfx/mono.mjs) for umakamon2. Not modified.

// mono.mjs
//
// VFX「モノクロ」。ONにしている間、アニメーション全体(シーンの絵と、ほかのVFXのすべて)をグレースケールにする。
// OFFにすると色が戻る。自分では何も描かない。
//
//   ・ONで IN_SEC 秒かけてグレーになり、OFF(release)で OUT_SEC 秒かけて色が戻る
//     (ホストのフェードアウト(8秒)は待たない。戻りきったらフィルタを外して、全画面の処理を省く)
//   ・明るさは見た目の明るさ(Rec.709 の輝度)で灰色にする
//   ・掛け方: インスタンスの stageFilter にフィルタを置くと、ホストが画面全体(stage)に掛ける(vfxHost.mjs を参照)
//
// ノブ: 割り当てなし。4つとも差し替えて、何もしない(大きさ・回転・透明度・スピードも効かない)。
// VFXの書き方は sample.mjs を参照。

import { Container, ColorMatrixFilter } from "../deps/pixi-v8-webworker.min.mjs";

const IN_SEC = 0.3;     // ONにしてからグレーになりきるまで(秒)
const OUT_SEC = 0.5;    // OFFにしてから色が戻りきるまで(秒)
const LUMA = [0.2126, 0.7152, 0.0722];   // 輝度の重み(Rec.709)

export default class MonoVfx {
  static singleton = true;   // 重ねない(もう一度出すと、前のものはすぐに消える。vfxHost.mjs を参照)
  static knobs = {
    0: {name: "none", initial: 64},
    1: {name: "none", initial: 64},
    2: {name: "none", initial: 64},
    3: {name: "none", initial: 64}
  };
  constructor(ctx){
    this.ctx = ctx;
    this.container = new Container();   // 描くものは無い(ホストの決まりで持っておく)
    this.filter = null;
    this.stageFilter = null;  // ホストが画面全体に掛けるフィルタ(効かせないときは null)
    this.amount = 0;          // グレーの具合(0=元の色、1=グレー)
    this.on = false;
  }
  async init(){
    let f = new ColorMatrixFilter();
    let [r, g, b] = LUMA;
    f.matrix = [r, g, b, 0, 0, r, g, b, 0, 0, r, g, b, 0, 0, 0, 0, 0, 1, 0];
    f.alpha = 0;   // 元の色との混ぜ具合(1でグレー)
    this.filter = f;
  }
  setKnob(index, value){
  }
  start(){
    this.on = true;
    this.amount = 0;
    this._apply();
  }
  release(){
    this.on = false;
  }
  stop(){
    this.on = false;
    this.amount = 0;
    this._apply();
  }
  update(dt){
    if(this.on){
      this.amount = Math.min(1, this.amount + (dt / IN_SEC));
    }else{
      this.amount = Math.max(0, this.amount - (dt / OUT_SEC));
    }
    this._apply();
  }
  _apply(){
    if(this.filter == null) return;
    this.filter.alpha = this.amount;
    this.stageFilter = (this.on || (this.amount > 0))? this.filter : null;
  }
}
