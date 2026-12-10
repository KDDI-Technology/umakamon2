// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/vfx/testOrbit.mjs) for umakamon2. Not modified.

// testOrbit.mjs
//
// テスト用のVFX。紫の点が6つ、輪になって回りながら、輪の大きさが変わる。音とは連動しない。
// ノブ2(番号1)は、ホストの決まった働き(回転とランダムパン = 位置と回転)のまま、値をこのVFXにも届けてもらう(keep: true)。
// 回すたび(値が変わるたび)に、点の見た目をランダムに変える:
//   塗りあり … 白い点1つはそのまま、ほかの5つ(はじめは紫)を、ランダムな1色にする(使う色は白とその1色だけ)
//   塗りなし … 点をすべて白い輪(線だけ)にする
// start のたびに、はじめの見た目(白1つ+紫5つ、塗りあり)へ戻る。
// VFXの書き方は sample.mjs を参照。

import { Container, Graphics } from "../deps/pixi-v8-webworker.min.mjs";

const DOTS = 6;
const COLOR = 0xA070FF;   // はじめの色(紫)
const FILL_RATE = 0.65;   // 回したときに「塗りあり」になる割合(残りは塗りなし)

// ランダムな色(白とはっきり違う、鮮やかな色)。色相は一周のどこでも、彩度は高め、明るさは最大
function randomColor(){
  let h = Math.random();
  let s = 0.55 + (Math.random() * 0.4);
  let f = (n) => {
    let k = (n + (h * 6)) % 6;
    return 1 - (s * Math.max(0, Math.min(k, 4 - k, 1)));
  };
  return (Math.round(f(5) * 255) << 16) | (Math.round(f(3) * 255) << 8) | Math.round(f(1) * 255);
}

export default class TestOrbitVfx {
  static randomPosition = true;   // start のたびに画面内のランダムな位置に出す
  // ノブ2(番号1): 決まった働き(回転とランダムパン)はそのまま、値も受け取る(keep)。初期値は決まった働きと同じ0
  static knobs = {1: {name: "rotation", initial: 0, keep: true}};
  constructor(ctx){
    this.ctx = ctx;
    this.container = new Container();
    this.dots = [];
    this.t = 0;
    this.knobV = null;   // 前に受け取ったノブ2の値(start の直後は null)
  }
  setKnob(index, value){
    if(index != 1) return;
    // start の直後の初期値は見た目を変えない。回されて値が変わったときだけランダムに変える
    if((this.knobV != null) && (value != this.knobV)){
      if(Math.random() < FILL_RATE){
        this._look(true, randomColor());
      }else{
        this._look(false, 0xFFFFFF);
      }
    }
    this.knobV = value;
  }
  async init(){
    for(let cnt = 0; cnt < DOTS; cnt++){
      let dot = new Graphics();
      this.dots.push(dot);
      this.container.addChild(dot);
    }
    this._look(true, COLOR);
    this.resize(this.ctx.width, this.ctx.height);
  }
  // 点を描き直す。fill=塗りあり、color=白以外の点の色(塗りなしのときは白い輪だけ)
  _look(fill, color){
    for(let cnt = 0; cnt < DOTS; cnt++){
      let dot = this.dots[cnt];
      dot.clear();
      if(fill){
        dot.circle(0, 0, 26).fill({color: (cnt == 0)? 0xFFFFFF : color});   // 1つだけ白くして、回る向きが分かるようにする
      }else{
        dot.circle(0, 0, 24).stroke({width: 4, color: 0xFFFFFF});
      }
    }
  }
  start(){
    this.t = 0;
    this.knobV = null;
    this._look(true, COLOR);
    this.update(0);
  }
  stop(){
  }
  update(dt){
    this.t += dt;
    let r = 140 + (80 * Math.sin(this.t * Math.PI * (2 / 3)));   // 3秒で1往復(60〜220)
    for(let cnt = 0; cnt < DOTS; cnt++){
      let a = ((cnt / DOTS) * Math.PI * 2) + (this.t * Math.PI);   // 2秒で1周
      this.dots[cnt].position.set(Math.cos(a) * r, Math.sin(a) * r);
    }
  }
  resize(w, h){
    this.container.scale.set(Math.min(w, h) / 600);
  }
}
